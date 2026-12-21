# MonoStudio Built-in Templates

This folder holds the built-in offline templates bundled with MonoStudio:

- `html/` — **HTML / CSS / JS** starter (`index.html`, `style.css`, `script.js`) with official HTML5 shield icon (`icon.svg`).
- `vanilla-js/` — **Vanilla JavaScript** starter (`main.js`, `package.json`, `README.md`) with official JavaScript square icon (`icon.svg`).

## Structure of a template folder

```text
packages/templates/<template-id>/
  template.json   # Metadata (id, name, category, badges, suggestedExtensions, openFile, etc.)
  icon.svg        # Card icon (official HTML5 / JS SVG)
  files/          # Starter files copied into the new project folder
```

Supported placeholders inside starter files:
- `{{projectName}}` — display name entered by the user
- `{{projectSlug}}` — URL/package-safe lowercase slug

## How to add a new built-in template

1. Create a folder under `packages/templates/<id>/` with `template.json`, `icon.svg`, and `files/`.
2. Register the template inside `packages/app/src/features/templates/bundledTemplates.ts`.
3. Rebuild the app — the template will appear immediately offline under **Starter Templates**.

## How to set up remote templates (GitHub + jsDelivr)

To serve additional or updated templates over the network without updating the app:

1. Create a public GitHub repository (for example, `monostudio-in/template-registry`).
2. Add a `catalog.json` at the repo root listing template objects (`id`, `name`, `description`, `category`, `iconUrl`, `archiveUrl` or `files`, `suggestedExtensions`, `commands`, `openFile`, `version`, `updatedAt`).
3. Put each template's starter files (or `.tar.gz`/`.zip` archive) and SVG/PNG icon inside `templates/<id>/` in that repo.
4. Tag a release or push to `main`. You can serve the catalog through **jsDelivr** (`https://cdn.jsdelivr.net/gh/<org>/<repo>@main/catalog.json`) or GitHub Raw.
5. Configure the catalog URL in MonoStudio Settings under **`templates.remoteUrl`** (or set it as the default remote URL in `packages/app/src/features/templates/templateStore.ts`).
6. Open the **Templates** page — MonoStudio auto-refreshes from the remote catalog, caches the result locally for offline use, and merges it with the built-in templates in `packages/templates/`.

> Keep all template `id` values unique (`html`, `vanilla-js`, etc.). When a remote template uses the same `id` as a built-in template, the remote metadata can update the card while keeping offline fallback intact.
