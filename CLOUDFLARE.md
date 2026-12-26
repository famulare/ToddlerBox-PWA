# Host a private ToddlerBox

One installation shares a library across the devices you admit. This guide assumes an existing Cloudflare account, a domain managed by Cloudflare and access to Workers, R2 and Zero Trust. For a trial on your own computer, use the [local instructions](README.md#try-it-locally).

**Cloudflare Access protects the family library.** The Worker relies on Access for ordinary photo, drawing and document requests. The parent key adds a second check for administrative actions. Keep every route behind Access. Use a separate installation for each household.

## Prepare the installation

1. Run `npm ci`, then `npx wrangler login` and `npx wrangler whoami`. Check that you have selected the intended account.
2. Choose an unused hostname, such as `play.example.com`. In Zero Trust, [create a self-hosted Access application](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/) for that exact hostname and **all paths**. Allow only your family’s sign-in addresses. Do this before attaching the domain to the Worker.
3. Create a dedicated R2 bucket in that account. Leave [public bucket access](https://developers.cloudflare.com/r2/buckets/public-buckets/) disabled, including the R2 development URL. The Worker uses its binding to access the bucket.
4. Copy `wrangler.jsonc` to `wrangler.production.jsonc`. This local copy is ignored by Git. Set a unique Worker `name`, your `account_id` and the new `bucket_name`. Keep the binding names `FAMILY` and `PARENT_ATTEMPTS`. Use a rate limit namespace ID reserved for this installation. Leave `workers_dev` and `preview_urls` false.

## Deploy behind Access

First deploy without routes. Generate a long random parent key in a password manager and save it there. Enter it at Wrangler’s secret prompt. Use a different key from the local example.

```sh
npm run check
npm run deploy
npx wrangler secret put PARENT_KEY --config wrangler.production.jsonc
```

Once the Access application is in place, add a [custom domain](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/) to the production configuration. Replace the example hostname with yours.

```jsonc
{
  // Keep the other settings in wrangler.production.jsonc.
  "routes": [{ "pattern": "play.example.com", "custom_domain": true }]
}
```

Run `npm run deploy` again. Verify in the dashboard that only the protected hostname serves the app. Check that anonymous requests are blocked.

```sh
TODDLERBOX_ORIGIN=https://play.example.com npm run smoke
```

The check reads the launcher, an asset, the parent page and API routes without following redirects. If it fails, remove the route and check the policy before continuing. In a fresh browser, confirm that visitors must sign in, an authorized user can open the launcher and parent actions still require the parent key. Try a sample drawing, photo import and download before using real family content.

For optional authenticated checks, configure a dedicated [Access service token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/) scoped to this application. Supply `CF_ACCESS_CLIENT_ID` and `CF_ACCESS_CLIENT_SECRET` through your private environment. Confirm that the origin belongs to you before running `TODDLERBOX_ORIGIN=https://play.example.com npm run smoke -- --authenticated`. That option sends the token to the selected origin.

## Updates and device storage

Keep the production configuration, hostname, bucket and parent secret stable. To update, run `npm ci`, `npm run check`, `npm run deploy` and the smoke check again. The deploy script reads the ignored production configuration. The development server uses the checked-in local configuration.

Offline copies stay on each device after a sign-in expires. Use trusted devices. Before clearing browser data or removing the Home Screen app, reconnect and check for pending saves in the parent menu on that device.
