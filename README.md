# Himalayan Highway — v22 (Vercel + Netlify Ready)

Zero-build static Three.js + WebGL2 driving game ready for **Vercel** or **Netlify**.

## Deploy to Vercel (fixes raw unstyled HTML page)
1. Extract `himalayan-truck-netlify-v22.zip`.
2. Upload the **entire** `himalayan-truck-netlify` folder contents (keeping `index.html`, `vercel.json`, `src/`, and `public/` side by side in the same root directory).
3. In Vercel Project Settings:
   - **Framework Preset:** `Other`
   - **Build Command:** *(empty)*
   - **Output Directory:** `.` *(also pinned in `vercel.json` so Vercel does not treat `public/` as the site root)*
   - If the folder sits inside a subfolder in GitHub, set **Root Directory** to `himalayan-truck-netlify`.
4. Redeploy.

## Deploy to Netlify
Drag and drop the extracted **`himalayan-truck-netlify`** folder onto Netlify Drop (`netlify.toml` is included).

## What's Fixed in v22
- Added **`vercel.json`** (`"framework": null`, `"buildCommand": ""`, `"outputDirectory": "."`, `"cleanUrls": false`, `"trailingSlash": false`).
- **Inlined all CSS directly in `index.html`** so styles and `.hidden` modal rules apply immediately without depending on an external CSS request (`src/style.css` is still kept in sync).
- **Capture-phase error listener + 5 s boot watchdog** in `index.html` to report exact missing `./src/...` or `./public/...` URLs if a deployment path is wrong.
- **Removed `transmission: 0.42` from windshield `glassMat` (`src/truck.js`)** so Three.js skips an unnecessary extra full-scene render pass every frame, improving mobile FPS.
- All `v21` features preserved: photo-rebuilt 3D truck (`front.png`, `rear.png`, `side.png` + derived PBR maps), smooth blended ~12% puddles, 20-minute day/weather cycle (Dawn, Day, Sunset+birds, Evening+birds, Midnight+Moon+3 stars, Rain, Snowfall covering rocks/trees/mountains/puddle spots), 4-bay 5 km Truck Stations with parked trucks and glowing empty green bay, decoupled `Low/Medium/High` Graphics + `60/90/120 FPS` + `250/500/1000 m` Render Distance, and `120 km/h` top speed.
