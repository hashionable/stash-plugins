# Contributing

Bug reports, ideas and pull requests are welcome. For a larger change, please open an issue first, so that we can talk about it.

Issues and pull requests are public. Leave out private folder names, server addresses and pictures of your own library.

## What is where

| Path | What it is |
|---|---|
| `plugins/ID/` | One folder for each plugin. `ID.yml` is its manifest: name, version and list of files. |
| `scripts/build-library.sh` | Makes the library: `index.yml` and one zip for each plugin. |
| `tests/` | The tests. `tests/duplicateReview/` has those of Duplicate Review. `tests/browser/` is the demo page of Scene Folder Filter. |
| `.github/workflows/` | `test.yml` tests every push and pull request. `publish.yml` publishes the library. |

## Set up

You need Git 2.40 or later, [Node.js](https://nodejs.org/) 24, Bash and `unzip`. On Windows, use WSL.

```sh
git clone https://github.com/hashionable/stash-plugins.git
cd stash-plugins
npm ci
```

The plugins have no build step. Stash loads the files as they are. The npm packages are only for the tests and the demo page.

## Test

```sh
npm test
```

Please add a test for what you change. If you fix a bug, write a test that fails without your fix.

## Look at it in a browser

```sh
npm run demo
```

This prints the address of a demo page that looks like Stash's Scenes page, with made-up folders. It needs no Stash. Load the page again after a change, and stop it with Ctrl+C. To use another port, run `PORT=8070 npm run demo`.

The demo page is only an imitation. To try a change in a real Stash, copy the plugin's folder there, as the plugin's README explains under "By hand".

## Raise the version with every plugin change

If you change anything in a plugin's folder, also its README:

1. Raise `version` in the plugin's manifest, for example from `0.1.0` to `0.1.1`.
2. Describe the change in [CHANGELOG.md](CHANGELOG.md).

`test.yml` checks the first step. A pull request that changes a plugin's folder but not its version fails.

Stash itself does not compare versions. It offers an update when the date in the library is later than the installed one, and that is the date of the last commit in the plugin's folder. So every change there reaches users as an update, and the version tells them what they have.

## Build the library on your computer

```sh
scripts/build-library.sh _site
```

This writes `index.yml` and the zip files to the folder `_site`. It uses the last commit, so commit your changes first. It does not write to a folder that has other files in it.

The script reads only simple manifests. It wants `name`, `version` and `description` on one line each, and the files under `javascript` and `css` one to a line. If it cannot read something, it stops and says what.

## How it is published

When a change to a plugin or to the build script reaches `main`, `publish.yml` runs the tests, builds the library and puts it on GitHub Pages. You can also start it by hand: open **Actions**, choose **Publish**, and click **Run workflow**.

## Publish your own copy

You can have a library of your own, with your own address.

1. Fork this repository on GitHub. Keep it public and keep the branch name `main`.
2. In your fork, open **Settings > Pages**. Under **Build and deployment**, choose **GitHub Actions** as the source.
3. Open the **Actions** tab. If GitHub asks, allow workflows to run.
4. Choose **Publish** and click **Run workflow**.
5. When it is done, your library is at `https://YOUR-NAME.github.io/stash-plugins/index.yml`. Put your GitHub name in place of `YOUR-NAME`. If you renamed the repository, change `stash-plugins` as well.
6. Add that address to Stash as a source, as the [README](README.md) explains.
7. Replace `hashionable` with your GitHub name in the links and addresses of the READMEs and this file, and in `url` in each plugin's manifest. Leave the copyright line in [LICENSE](LICENSE) as it is. You can add your own below it.

Install a plugin from one library only. If you had it from this one, uninstall it before you install it from yours.

## License

This project has the [MIT license](LICENSE), and so does everything you contribute to it. Do not copy code from Stash, its plugin library template or CommunityScripts. They have another license, AGPL-3.0, which does not fit with this one.
