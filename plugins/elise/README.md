# ELISE plugin for Claude and ChatGPT

ELISE's remote MCP server plus a welcome skill (`primeros-pasos`), ADR-152. One folder, two manifests:

| File                         | Read by |
| ---------------------------- | ------- |
| `.claude-plugin/plugin.json` | Claude  |
| `.mcp.json`                  | Claude  |
| `plugin.json`                | ChatGPT |
| `mcp.json`                   | ChatGPT |
| `skills/`                    | Both    |

Requests go to `elise-lime.vercel.app` with the account the person connects by OAuth. The plugin
holds no secrets and stores nothing. Raise `version` in both manifests on every release.

## Claude

```bash
cd plugins/elise && zip -r /tmp/elise-claude.zip .claude-plugin .mcp.json skills README.md
```

Customize → Plugins → Add → Upload plugin → the zip. Then connect ELISE from the plugin's
Connectors tab.

## ChatGPT

`.agents/plugins/marketplace.json` lists this folder. Open the repository in the ChatGPT desktop
app, restart it, install ELISE from Plugins and run its setup, which starts the welcome skill.
Custom MCP servers depend on the plan and the workspace's policies.
