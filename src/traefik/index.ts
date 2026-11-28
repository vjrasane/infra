import composeFileContent from "./traefik.yml";
import { cloudflareSecrets } from "../cloudflare-ddns";
import { dir, commonPerms as perms } from "../lib/files";
import { toEnvFile } from "../lib/utils";
import { startService } from "../lib/services";
import setCloudflareIpsScriptContent from "./set-traefik-cloudflare-ips.sh";
import setCloudflareFirewallScriptContent from "./set-cloudflare-firewall.sh";
import { register } from "../lib/context";
import { docker } from "../lib/cache";

const tailnetIp4 = "100.64.0.0/10";
const tailnetIp6 = "fd7a:115c:a1e0::/48";
const extraIps = [
  "127.0.0.1/32",
  "172.16.0.0/12",
  "10.0.0.0/8",
  "192.168.0.0/16",
  tailnetIp4,
  tailnetIp6,
];

const serviceDir = dir("/opt/traefik", perms);

const composeFile = serviceDir.file("compose.yaml", composeFileContent, perms);
const secretsFile = serviceDir.file(
  ".env",
  cloudflareSecrets().then(toEnvFile),
  { ...perms, mode: "0600" },
);
const setCloudflareIpsScript = serviceDir
  .file("set-traefik-cloudflare-ips.sh", setCloudflareIpsScriptContent, perms)
  .script([composeFile.dirPath, ...extraIps]);

const setCloudflareFirewallScript = serviceDir
  .file("set-cloudflare-firewall.sh", setCloudflareFirewallScriptContent, perms)
  .script(["eth0", "443", ...extraIps]);

export const traefik = async () => {
  await composeFile.create();
  await secretsFile.create();
  await startService("traefik", composeFile.dirPath, {
    networks: ["traefik"],
  });
};

export const setCloudflareIpsCronjob = async () => {
  await setCloudflareIpsScript
    .cronjob("set cloudflare ips", {
      minute: "0",
      hour: "5",
    })
    .create()
    .then(register(setCloudflareIpsScript.exec));
};

export const setCloudflareFirewallCronjob = async () => {
  await setCloudflareFirewallScript
    .cronjob("set cloudflare firewall", {
      minute: "0",
      hour: "5",
    })
    .create()
    .then(register(setCloudflareFirewallScript.exec));
};

export const filterTraffic = async () => {
  await setCloudflareFirewallCronjob();
  await setCloudflareIpsCronjob();
};

export const refreshTraefikCert = async () => {
  await docker.docker_compose_v2("Stop traefik before cert refresh", {
    project_src: serviceDir.path,
    state: "absent",
    remove_orphans: true,
  });

  await docker.docker_volume("Remove traefik letsencrypt volume", {
    volume_name: "traefik-letsencrypt",
    state: "absent",
  });

  await docker.docker_compose_v2("Recreate traefik after DNS update", {
    services: "traefik",
    project_src: serviceDir.path,
    pull: "missing",
  });
};
