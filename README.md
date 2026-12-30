# Nail Salon 💅

A simple nail-painting toy for little kids. It has no words, ads, accounts or in-app purchases, and it works offline.

- **Hand screen:** tap a finger to zoom in on that nail. Use the circles at the top to change the skin tone. The nail button switches every nail between square, rounded, oval, almond and pointy.
- **Nail screen:**
  - **Brush:** paint with your finger
  - **Glitter:** sparkly glitter that twinkles
  - **Shimmer:** pearly, shiny paint
  - **Bucket:** fill the whole nail with one tap
  - **Stripes, dots and hearts:** tap the nail to add the pattern in the current color
  - **Stickers:** heart, star, flower, gem, pearl, bow, butterfly and rainbow
  - **Bubbles:** wash the nail clean
  - **Hand:** go back to the whole hand
  - **Speaker:** turn sound on or off

It's plain HTML, CSS and JavaScript, with no build step and no dependencies.

The hand is a 3D render made with Blender, one image per skin tone, in `img/`. To change the hand, edit and re-run `tools/render_hand.py`. Instructions are at the top of that file; it needs `pip install bpy scikit-image`.

## Put it on the iPad

1. **Turn on GitHub Pages** (one time). In this repository go to **Settings → Pages**. Under "Build and deployment", set Source to **Deploy from a branch**, then Branch **main** and folder **/ (root)**, and click **Save**. After a minute or two it will show the address, which is usually `https://<your-username>.github.io/nail-salon/`.
   - For a private repository, GitHub Pages needs a paid plan such as GitHub Pro. On a free account, make the repository public (Settings → General → Danger Zone → Change visibility). The only thing anyone could see is the game's code.
2. **On the iPad, open that address in Safari** while on Wi-Fi.
3. Tap **Share** (the square with an arrow), then **Add to Home Screen**, then **Add**.
4. Open it once from the new home-screen icon while still on Wi-Fi. After that it works with no internet.

**Updates:** when the code changes, open the app once on Wi-Fi. It downloads the new version in the background and uses it the next time it's opened.

## Keep her in the app (Guided Access)

1. **Settings → Accessibility → Guided Access**: turn it on and set a passcode.
2. Open Nail Salon and **triple-click** the top button (or the Home button on older iPads), then tap **Start**.
3. To exit, triple-click again and enter the passcode.

## Run it on a computer

Serve the folder with any static server, for example `python3 -m http.server`, then open `http://localhost:8000`.
