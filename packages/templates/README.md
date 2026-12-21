# MonoStudio Built-in Templates

Right now, **no starter templates are bundled directly inside the app** — all templates (including `html` and `vanilla-js`) are loaded externally from the remote registry:

- Repository: `https://github.com/monostudio-in/template-registry` (cloned locally at `packages/external/templates/`)
- Default catalog URL:
  `https://cdn.jsdelivr.net/gh/monostudio-in/template-registry@main/catalog/templates.json`
- Override setting in MS Code: **`templates.remoteUrl`**

This keeps the app APK smaller and lets you add or update templates without rebuilding the app.

---

## How to add a **built-in (offline)** template later

If you ever want to bundle a template directly inside the app so it works completely offline on first launch:

1. Create a folder here (optional reference copy):
   ```text
   packages/templates/<template-id>/
     template.json   # Full TemplateDefinition metadata
     icon.svg        # Optional icon (.svg, .png, .webp)
     files/          # Starter project files
   ```
2. Add the template object to **`BUNDLED_TEMPLATES`** in:
   ```text
   packages/app/src/features/templates/bundledTemplates.ts
   ```
   > **Important:** The app does **NOT** automatically scan folders in `packages/templates/` at runtime or replace `{{projectName}}` / `{{projectSlug}}` placeholders automatically. Put final, ready-to-write file contents directly inside `files.bundledFiles` (`{ path, content }`).
3. Set **`isBundled: true`** and **`files.source: 'bundled'`**.
4. For card icons, set **`thumbnail`** using ONE of these supported formats:
   - String URL / data URI: `"thumbnail": "https://.../icon.png"` or `"data:image/svg+xml;..."`
   - Thumbnail object with URL(s): `"thumbnail": { "urls": ["https://.../icon.svg"] }`
   - Fallback gradient + glyph: `"thumbnail": { "gradient": ["#e44d26", "#f16529"], "glyph": "</>", "accent": "#ffffff" }`
   > **Note:** Dropping `icon.png` or `icon.svg` into a folder alone will **NOT** auto-load, and `iconUrl` is **not** read by the UI — always use the **`thumbnail`** field.
5. If a remote template uses the same `id` as a built-in template, `mergeBundledAndRemoteTemplates()` lets remote metadata update the card while keeping the built-in offline `files` intact (when remote `files.source === 'zip'`).
6. Rebuild the app (`npm run build`).

---

## Exact `TemplateDefinition` fields

```json
{
  "id": "html",
  "category": "web",
  "order": 1,
  "isBundled": true,
  "title": { "en": "HTML / CSS / JS" },
  "description": { "en": "Clean starter website." },
  "tags": ["html", "css", "js", "web"],
  "thumbnail": "https://cdn.jsdelivr.net/gh/monostudio-in/template-registry@main/html/icon.svg",
  "runtimes": {
    "recommended": "alpine",
    "supported": ["alpine", "native"]
  },
  "runtimePackages": {
    "alpine": [],
    "native": []
  },
  "extensions": [
    {
      "publisher": "sou6900",
      "id": "liveserver",
      "name": "Live Server",
      "detail": "Instant local preview with live reload in Mono Browser."
    }
  ],
  "mainFile": "index.html",
  "namePrefix": "html",
  "post": {
    "run": { "kind": "liveserver", "value": "index.html" }
  },
  "estimate": {
    "sizeMB": 0.1,
    "minutes": 1,
    "needsNetwork": false
  },
  "files": {
    "source": "bundled",
    "bundledFiles": [
      { "path": "index.html", "content": "<!DOCTYPE html>..." }
    ]
  }
}
```

Valid `category` values: `web`, `scripting`, `programming`, `database`, `mobile`, `ai` (see `packages/app/src/features/templates/types.ts` for the exact type definitions).

---

## How to add an **external (remote)** template instead

1. Add a folder in `packages/external/templates/<template-id>/` with `template.json`, your icon (any filename such as `icon.svg` or `icon.png`), and `files/`.
2. Add the same entry (with `files.bundledFiles` embedded and `thumbnail` pointing to your jsDelivr / HTTPS icon URL) to:
   ```text
   packages/external/templates/catalog/templates.json
   ```
3. Commit and push `packages/external/templates/` to `https://github.com/monostudio-in/template-registry` (`main`).
4. Refresh the **Templates** page in MS Code — the new template appears immediately without rebuilding the app.
