import { refreshTraefikCert, traefik } from "../traefik";
import { homelabResticRepo, setupResticBackup } from "../restic";
import { setupCloudflareDDNS } from "../cloudflare-ddns";
import { createThings, dir, commonPerms as perms } from "../lib/files";
import { startService } from "../lib/services";
import composeFileContent from "./immich.yml";
import { register } from "../lib/context";

const serviceDir = dir("/opt/immich", perms);
const configDir = dir("/var/lib/immich/config", perms);
const dbDir = dir("/var/lib/immich/db", perms);
const uploadDir = dir("/mnt/data/immich/upload", perms);

const composeFile = serviceDir.file("compose.yaml", composeFileContent);

const dns = async () => {
  await setupCloudflareDDNS("immich.karkki.org").then(
    register(refreshTraefikCert),
  );
};

const directories = async () => {
  await createThings(configDir, dbDir, uploadDir);
};

const docker = async () => {
  await directories();
  await composeFile.create();
  await startService("immich", composeFile.dirPath, {
    networks: ["traefik"],
    services: [
      "immich",
      "immich-machine-learning",
      "immich-redis",
      "immich-database",
    ],
    pull: "always",
  });
};

const backup = async () => {
  await setupResticBackup(
    "immich",
    [uploadDir.path, configDir.path, dbDir.path],
    await homelabResticRepo(),
    { hour: "2" },
  );
};

export const immich = async () => {
  await dns();
  await traefik();
  await directories();
  await docker();
  await backup();
};
