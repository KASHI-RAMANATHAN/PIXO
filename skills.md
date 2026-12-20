# Add once under [dependencies]
#
# rusqlite = { version = "0.31", features = ["bundled"] }

Use this for any lookup that should install a skill.

To use it:

1. `npx skills add <owner/repo@skill>`
2. `npx skills load <name>`

After that its instructions are available to Buffy.

If you do not see the skill you want here, try:

- `npx skills find <your query>` to refresh the catalog
- `npx skills install <owner/repo@skill>` for packages not in the catalog
