<img src="assets/recapin-logo.svg" alt="Recapin" width="240">

Recapin turns your own LinkedIn files into cards you can share: your impressions, your most seen post, your busiest month, the person you chatted with most, your activity and a summary of the year.

Your files are read in your browser and are never uploaded.

## Use it

You need at least one of these files from LinkedIn. Each one unlocks different cards.

| File | How to get it | What it unlocks |
| --- | --- | --- |
| Analytics (`.xlsx`) | Open [your post analytics](https://www.linkedin.com/analytics/creator/content/) on a computer, set a custom date range from 1 January 2026 to today, then choose Export | Impressions, most seen post, busiest month |
| Data archive (`.zip`) | Open [Get a copy of your data](https://www.linkedin.com/mypreferences/d/download-my-data) and request the larger archive. It can take a day or more | Most chatted person, activity, your post's text, your name and headline |

Add the files to the page, then download the cards as PNG images. To look around first, choose **Try it with sample data**.

## Run it locally

The whole site is one HTML file with no dependencies. Clone the repo and open `index.html` in a browser.

```sh
git clone https://github.com/Shamilvm/RecapIn.git
cd RecapIn
open index.html   # macOS; on other systems, open the file in your browser
```

The LinkedIn sign-in button is hidden here because it needs a server.

## Host it

**Without sign-in:** put `index.html` on any static host, such as GitHub Pages.

**With optional LinkedIn sign-in:** use Vercel, which also runs the small function in `api/linkedin.mjs`.

1. Import your copy of the repo into [Vercel](https://vercel.com/new). `vercel.json` holds the build settings.
2. Create an app at [LinkedIn Developers](https://www.linkedin.com/developers/apps). It must be linked to a LinkedIn Page, and a page admin must verify it.
3. In the app's Products tab, request **Sign In with LinkedIn using OpenID Connect**, and **Share on LinkedIn** for the Post now button.
4. In the Auth tab, add your redirect URL, using your own address:
   `https://YOUR-SITE.vercel.app/auth/linkedin/callback`
5. In Vercel, add these environment variables, then redeploy:

| Variable | Value |
| --- | --- |
| `LINKEDIN_CLIENT_ID` | Client ID from the Auth tab |
| `LINKEDIN_CLIENT_SECRET` | Client Secret from the Auth tab. Never commit it |

The button appears once both variables are set. Sign-in works only on addresses you added in step 4, so Vercel preview links won't work unless you add them too.

Sign-in fills in the name and photo. LinkedIn does not share the headline this way, so it comes from the data archive or is typed in.

**Post now** publishes one or more cards and the text as one post on the person's LinkedIn. It asks for posting permission only when someone presses it. Plain sign-in never does.

## Privacy

- The page's Content Security Policy blocks network requests from its code (`connect-src 'none'`), and fonts are built in. Once the page has loaded, it can make cards offline.
- So a refresh does not lose the cards, the tab keeps what they need in `sessionStorage`: this year's numbers, name, photo and most chatted person. Files and messages are never kept. **Clear my data** removes it.
- Message text is never shown. The chat card uses names, dates and counts, and the name can be hidden.
- If someone signs in, the function asks LinkedIn for their name and photo, passes them to the page and stores nothing. It never receives their files.
- If someone chooses Post now, the cards they pick and the text pass through the function to LinkedIn. It keeps none of it, and the access token is never stored or sent to the browser.

## Development

| Path | What it is |
| --- | --- |
| `index.html` | The page, file readers and card drawing |
| `assets/` | Logos |
| `api/linkedin.mjs` | Optional LinkedIn sign-in and Post now |
| `test/` | Tests for the sign-in, posting and the build |
| `vercel.json` | Build settings and sign-in addresses |

Run the tests with a current version of Node.js. There is nothing to install.

```sh
node --test
```

The year is set by `YEAR` in `index.html`. The page text and dates mention 2026 separately, so update those too for another year.

Issues and pull requests are welcome. Never attach a real LinkedIn export to one: it contains private messages.

## License

The code is under the [MIT License](LICENSE). The built-in fonts keep their own license, listed below.

## Credits

The built-in fonts, [Gabarito](https://github.com/naipefoundry/gabarito) and [Figtree](https://github.com/erikdkennedy/figtree), and Caveat Brush, which the logo lettering is drawn from, use the [SIL Open Font License 1.1](https://openfontlicense.org).

Recapin is not affiliated with or endorsed by LinkedIn. LinkedIn is a trademark of LinkedIn Corporation.
