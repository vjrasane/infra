import { docker } from "../lib/cache";

interface ServiceOpts {
  services?: string[];
  networks?: string[];
  pull?: "always" | "missing" | "never" | "policy" | undefined;
}

export const startService = async (
  name: string,
  path: string,
  opts: ServiceOpts = {},
) => {
  const { services, networks = [], pull = "missing" } = opts;
  await Promise.all(
    networks.map((network) =>
      docker.docker_network(`Create ${network} network for service ${name}`, {
        name: network,
      }),
    ),
  );

  await docker.docker_compose_v2("Start " + name, {
    project_name: name,
    project_src: path,
    services: services ?? [name],
    pull,
  });
};
