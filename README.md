# Stash plugins

A small plugin library for [Stash](https://github.com/stashapp/stash), the self-hosted media organizer. You add its address to Stash once. After that you install, update and remove its plugins inside Stash.

This is not an official Stash project.

## Plugins

| Plugin | What it does | Needs |
|---|---|---|
| [Scene Folder Filter](plugins/sceneFolderFilter/README.md) | Adds a folder button beside the search box on the Scenes page, with favorite folders. | Stash 0.31 or later |
| [Duplicate Review](plugins/duplicateReview/README.md) | Filters the Scene Duplicate Checker by folder, and compares the copies of a set side by side. | Stash 0.32.1 |
| [Random Sort](plugins/randomSort/README.md) | Adds an R button to the Scenes, Images and Galleries pages that shows them in random order, and in a new one with every click. | Stash 0.31 or later |

![Scene Folder Filter: the folder button and its pop-up on the Scenes page](docs/images/folder-popup.png)

![Two copies of a scene side by side in Duplicate Review](docs/images/duplicate-review.png)

The pictures show demo pages with made-up folders and files.

## Add the library to Stash

1. In Stash, open **Settings > Plugins**.
2. Under **Available Plugins**, click **Add source**.
3. Fill in the window:
   - **Name:** `hashionable`
   - **Source URL:** `https://hashionable.github.io/stash-plugins/index.yml`
   - **Local path:** `hashionable` (the folder in which Stash keeps the plugins of this library)
4. Click **Confirm**.

## Install a plugin

1. Under **Available Plugins**, click the library's name to open its list.
2. Tick the plugin and click **Install**.
3. Reload the page in your browser.

## Update

Stash does not tell you when there is an update. To look for one:

1. Open **Settings > Plugins**.
2. Under **Installed Plugins**, click **Check for updates**. Stash then lists the plugins that have an update.
3. Tick the plugin and click **Update**.
4. Reload the page in your browser.

The [changelog](CHANGELOG.md) says what is new.

## Uninstall

1. Under **Installed Plugins**, tick the plugin and click **Uninstall**.
2. Reload the page in your browser.

To remove the library as well, click **Delete** beside its name under **Available Plugins**.

## Questions and problems

Each plugin has its own page with instructions, limits and troubleshooting. If that does not help, [open an issue](https://github.com/hashionable/stash-plugins/issues). Issues are public, so leave out private folder names and server addresses, also in pictures.

## Change it or make your own

See [CONTRIBUTING.md](CONTRIBUTING.md). It also explains how to publish your own copy of this library.

## License

[MIT](LICENSE)
