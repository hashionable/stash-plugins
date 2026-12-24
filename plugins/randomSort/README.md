# Random Sort

Adds an **R** button to the toolbar of [Stash](https://github.com/stashapp/stash), between the filter button and the sorting. Click it to see your scenes, images or galleries in random order. Click it again for a new random order.

It needs **Stash 0.31 or later**. Your version is in **Settings > About**.

## Install

There are two ways. Use only one of them, or Stash has the plugin twice.

### From the library

This way you can update inside Stash.

1. In Stash, open **Settings > Plugins**.
2. Under **Available Plugins**, click **Add source**. If you already have this library, go on with step 4.
3. Fill in the window and click **Confirm**:
   - **Name:** `hashionable`
   - **Source URL:** `https://hashionable.github.io/stash-plugins/index.yml`
   - **Local path:** `hashionable` (the folder in which Stash keeps the plugins of this library)
4. Click the name `hashionable` in the list to open it.
5. Tick **Random Sort** and click **Install**.
6. Reload the page in your browser.

### By hand

1. On the [page of this project](https://github.com/hashionable/stash-plugins), click **Code**, then **Download ZIP**, and unpack the file.
2. Find the folder with Stash's `config.yml`. With Docker, it is the folder on your server that you gave Stash for its configuration.
3. In that folder, open the folder `plugins`. Make it if it is not there.
4. Copy the folder `randomSort`, which is inside `plugins` in the unpacked files, into it.
5. In Stash, open **Settings > Plugins** and click **Reload plugins**.
6. Reload the page in your browser.

## Use

Open **Scenes**, **Images** or **Galleries** and click **R**.

- **A new order:** click **R** again. You are then back on the first page.
- **Other pages of the same order:** use the page buttons as always. The order stays until you click **R** again.
- **Back to another order:** choose it in Stash's sorting, to the right of the button.

The toolbar stays where it is when you click **R**. For this, the sorting is always as wide as its longest name.

Your search and filters stay, so you can also shuffle only what they find. While the order is random, the button is darker.

The plugin sets Stash's own Random sorting. It saves nothing and never changes your library.

## Limits

- The button is only on the main Scenes, Images and Galleries pages, not on the lists of performers, studios, tags or groups.
- While you have something selected, the button is hidden, as the sorting is.
- Each order is random by itself, so something you just saw can come up again. In a small library, or with a narrow filter, this happens often.
- The Back button of the browser does not bring back the order before.
- Stash calls its plugin support experimental. An update of Stash can break this plugin.

## Update

Stash does not tell you when there is an update.

- **From the library:** open **Settings > Plugins** and click **Check for updates** under **Installed Plugins**. If Random Sort is listed, tick it and click **Update**.
- **By hand:** delete the old `randomSort` folder and follow the steps under [By hand](#by-hand) again.

Then reload the page in your browser. The [changelog](https://github.com/hashionable/stash-plugins/blob/main/CHANGELOG.md) says what is new.

## Uninstall

- **From the library:** open **Settings > Plugins**. Under **Installed Plugins**, tick **Random Sort** and click **Uninstall**.
- **By hand:** delete the `randomSort` folder that you copied. Then click **Reload plugins** in **Settings > Plugins**.

Then reload the page in your browser.

## There is no R button

1. Check that you are on the main **Scenes**, **Images** or **Galleries** page and that nothing is selected.
2. Check in **Settings > About** that you have Stash 0.31 or later.
3. Check that Stash is not in **Troubleshooting mode**, which turns off all plugins.
4. Open **Settings > Plugins** and check that Random Sort is in the list and is not disabled.
5. Reload the page with Ctrl+F5 (on a Mac, Cmd+Shift+R).
6. Still nothing? Press F12 and open the **Console** tab. Look for a message that starts with "Random Sort". Include it if you [open an issue](https://github.com/hashionable/stash-plugins/issues).

## License

[MIT](https://github.com/hashionable/stash-plugins/blob/main/LICENSE)
