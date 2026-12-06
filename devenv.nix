{
  pkgs,
  lib,
  config,
  inputs,
  ...
}:
let
  dfKeys = inputs.dotfiles.keys;

  toAge =
    k:
    builtins.readFile (
      pkgs.runCommand "ssh-to-age" { nativeBuildInputs = [ pkgs.ssh-to-age ]; } ''
        echo "${k}" | ssh-to-age | tr -d '\n' > $out
      ''
    );

  personalAge = map toAge (builtins.filter (lib.hasPrefix "ssh-ed25519 ") dfKeys.encryptionKeys) ++ [
    dfKeys.age
  ];

  hostKeys = {
    ocivm-a1 = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIJyyCQt6ZpzHUhZUDTdfcAnwu4EC6rg0/olswFvWrec4";
    ocivm-e2 = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIPJuxn5GJIhRlyfTBQbdo3YEZaknxqvW2kaGXQgvPm78";
    rpi5-01 = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIBZmE22JDrfIGZo4I80ZNMmZlsGNqgTWSNJgozshos3E";
  };

  hostNames = builtins.attrNames hostKeys;
  hostAge = builtins.mapAttrs (_: toAge) hostKeys;

  recipients = extra: lib.concatStringsSep "," (personalAge ++ extra);

  sopsConfig = pkgs.writeText "sops.yaml" (
    builtins.toJSON {
      creation_rules =
        map (h: {
          path_regex = "^confsync/hosts/${h}/";
          age = recipients [ hostAge.${h} ];
        }) hostNames
        ++ [
          {
            path_regex = "^confsync/common/";
            age = recipients (builtins.attrValues hostAge);
          }
          {
            path_regex = ".*";
            age = recipients (builtins.attrValues hostAge);
          }
        ];
    }
  );
in
{
  # Disable helm plugins to avoid warnings polluting cdk8s helm template output
  env = {
    HELM_PLUGINS = "";
    ANSIBLE_CONFIG = "ansible/ansible.cfg";
    # Register the raw-yaml import loader for every node process in the shell
    NODE_OPTIONS = "--import ${config.devenv.root}/loaders/register.mjs";
  };

  languages.javascript = {
    enable = true;
    npm.enable = true;
    package = pkgs.nodejs_22;
  };

  languages.rust.enable = true;

  languages.typescript.enable = true;

  languages.ansible.enable = true;

  packages = with pkgs; [
    backblaze-b2
    cdk8s-cli
    kubectl
    kubernetes-helm
    just
    samba
    bws
    sops
    sqlite
    cook-cli
    oci-cli
    opentofu
  ];

  scripts.b2.exec = "backblaze-b2 $@";

  claude.code = {
    enable = true;
    mcpServers = {
      kubernetes = {
        type = "stdio";
        command = "npx";
        args = [
          "-y"
          "kubernetes-mcp-server@latest"
        ];
      };
    };
  };

  enterShell = ''
    install -m 0644 ${sopsConfig} .sops.yaml
    set -a
    source <(sops -d --output-type dotenv secrets.env)
    set +a
  '';

  tasks = {
    "ansible:requirements" = {
      exec = "ansible-galaxy collection install -r ansible/requirements.yml";
      execIfModified = [ "ansible/requirements.yml" ];
      after = [ "devenv:enterShell" ];
    };
  };

  git-hooks.hooks = {
    nixfmt.enable = true;
    check-shebang-scripts-are-executable.enable = true;
    check-symlinks = {
      enable = true;
      excludes = [ "/multi-user\\.target\\.wants/stack-" ];
    };
    check-yaml.enable = true;
    ripsecrets.enable = true;
    shellcheck.enable = true;
    shfmt.enable = true;
    trim-trailing-whitespace.enable = true;
    end-of-file-fixer.enable = true;
  };
}
