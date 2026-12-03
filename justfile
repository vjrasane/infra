default:
    @just --list

hooks:
    @devenv tasks run devenv:git-hooks:run

deploy *ARGS:
    npm run deploy -- {{ARGS}}

confsync limit="all" *ARGS:
    cd ansible && ansible-playbook confsync.yml --limit {{limit}} {{ARGS}}
