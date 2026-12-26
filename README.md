# ToddlerBox

A first computer for little kids, built for an iPad. Draw a picture, flip through family photos, play the piano, type a story, sound out words or count things. Each activity has the same big Home button. Kids can wander between them at their own pace.

![ToddlerBox home screen with six illustrated buttons for Paint, Photos, Music, Typing, Reading and Math](docs/launcher.png)

ToddlerBox is an installable web app. After the first online visit, the activities, piano and recorded speech work offline. Paint and Typing save on the device and sync when the app is open and connected. If two devices edit the same work offline, both versions survive.

This is the web edition of [ToddlerBox for Linux](https://github.com/famulare/ToddlerBox). You can run it locally or host a private copy for your family.

## Try it locally

With Node.js 22.12 or newer and npm installed, run the following in a terminal.

```sh
git clone https://github.com/famulare/ToddlerBox-PWA.git
cd ToddlerBox-PWA
npm ci
npm run dev
```

Open the local address Wrangler prints. Storage is emulated on your computer. You can try all six activities without a Cloudflare account. Photos starts empty.

To try the parent controls, create a file named `.dev.vars` in the project root with a line like `PARENT_KEY=local-test-only` and restart the dev server. Hold **☰** for three seconds or open `/parent/` and enter that key. You can add photos, download drawings and typing pages, and change activity settings. Use sample content for local testing.

## Use it on an iPad

Follow the [private hosting guide](CLOUDFLARE.md) to set up your own Worker, private R2 bucket and Cloudflare Access policy. **Protect the entire site before putting family data in it.** The parent key only locks administrative actions. Anyone admitted to the app can browse the shared library.

Visit your protected site in Safari, sign in and choose **Add to Home Screen**. Open the installed app while online so it can finish downloading. Safari and the Home Screen app can have separate local libraries. If you see **Sign in to sync**, sign in from the installed app. Keep it open until pending work has synced.

## Development

```sh
npm run check
npx playwright install webkit
npm test
```

The check builds the offline app and bundles the Worker in dry-run mode. Playwright starts its own HTTPS server with disposable storage. The tests cover all six activities, offline use, sync conflicts and parent controls.

## License and credits

The application code is available under the [MIT License](LICENSE). Bundled media retain their individual licenses. Keep the credits, notices and source material with any redistribution.

- [Music](public/music/CREDITS.md) includes original arrangements and piano samples from VSCO 2 Community Edition.
- [Reading](public/reading/README.md) includes [artwork and speech](public/reading/upstream-README.md) under MIT, CC BY-SA 3.0, CC BY-SA 4.0 and GPL-3.0-or-later terms. See the [source records](public/reading/upstream-sources.json) and [licenses](public/reading/licenses/).
- [Math](public/math/README.md) uses number recordings produced with Piper and illustrations from Reading.

The launcher and tools use artwork from the Linux edition. The toy-box app icon was generated using the original Paint and Photos icons as style references.
