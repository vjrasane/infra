import { startService } from "../lib/services";
import { homelabResticRepo, setupResticBackup } from "../restic";
import { refreshTraefikCert } from "../traefik";
import composeFileContent from "./jellyfin.yml";
import { setupCloudflareDDNS } from "../cloudflare-ddns";
import { createThings, dir, commonPerms as perms } from "../lib/files";
import { traefik } from "../traefik";
import { register } from "../lib/context";

const serviceDir = dir("/opt/jellyfin", perms);
const configDir = dir("/var/lib/jellyfin/config", perms);

const composeFile = serviceDir.file("compose.yaml", composeFileContent);

const dns = async () => {
  await setupCloudflareDDNS("jellyfin.karkki.org").then(
    register(refreshTraefikCert),
  );

  // if (dnsChanged) refreshTraefikCert.register();
};

const directories = async () => {
  await createThings(serviceDir, configDir);
};

const docker = async () => {
  await directories();
  await composeFile.create();
  await startService("jellyfin", composeFile.dirPath, {
    networks: ["traefik"],
  });
};

const backup = async () => {
  await setupResticBackup(
    "jellyfin",
    [configDir.path],
    await homelabResticRepo(),
    { hour: "3" },
  );
};

export const jellyfin = async () => {
  await dns();
  await traefik();
  await directories();
  await docker();
  await backup();
};
