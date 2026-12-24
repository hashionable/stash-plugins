# Scene Folder Filter

Adds a folder button to the right of the search box on the Scenes page of [Stash](https://github.com/stashapp/stash). Click it, choose a folder, and Stash shows only the scenes in that folder and its subfolders. Folders you use often can be kept at the top as favorites.

![The pop-up with favorites at the top and all folders below](../../docs/images/folder-popup.png)

The pictures on this page show a demo page with made-up folders.

It needs **Stash 0.31 or later**. Your version is in **Settings > About**. The plugin was checked against the source code of Stash 0.32.1.

## Install

There are two ways. Use only one of them, or Stash has the plugin twice.

### From the library

This way you can update inside Stash.

1. In Stash, open **Settings > Plugins**.
2. Under **Available Plugins**, click **Add source**.
3. Fill in the window and click **Confirm**:
   - **Name:** `hashionable`
   - **Source URL:** `https://hashionable.github.io/stash-plugins/index.yml`
   - **Local path:** `hashionable` (the folder in which Stash keeps the plugins of this library)
4. Click the name `hashionable` in the list to open it.
5. Tick **Scene Folder Filter** and click **Install**.
6. Reload the page in your browser.

### By hand

1. On the [page of this project](https://github.com/hashionable/stash-plugins), click **Code**, then **Download ZIP**, and unpack the file.
2. Find the folder with Stash's `config.yml`. With Docker, it is the folder on your server that you gave Stash for its configuration.
3. In that folder, open the folder `plugins`. Make it if it is not there.
4. Copy the folder `sceneFolderFilter`, which is inside `plugins` in the unpacked files, into it.
5. In Stash, open **Settings > Plugins** and click **Reload plugins**.
6. Reload the page in your browser.

To change to the library later, first delete the `sceneFolderFilter` folder that you copied and click **Reload plugins**. Then install from the library. Your favorites stay.

## Use

Open **Scenes** and click the folder button.

- **Choose a folder:** click its name. The arrow in front of a name shows its subfolders.
- **Find a folder:** type part of its name in the box at the top. This looks through folders at all levels.
- **Keep a favorite:** click the star beside a folder. Click it again to remove the favorite. Top-level folders have no star.
- **Close the pop-up:** press Escape or click beside it.

While a folder is chosen, its name is on the button:

![The button with the name of the chosen folder, and the x that clears it](../../docs/images/folder-active.png)

- **Show all folders again:** click the **x** beside the name. Your search, sorting and other filters stay.
- **Change to another folder:** click the button and choose it. The pop-up opens at the current folder, so the folders beside it are close by. Scroll up for your favorites. The new folder replaces the old one.

The plugin sets Stash's own Folder filter. A folder that you choose in Stash's filters therefore also shows on the button, and the x clears it there too.

## Update

Stash does not tell you when there is an update.

**From the library:**

1. Open **Settings > Plugins**.
2. Under **Installed Plugins**, click **Check for updates**.
3. If Scene Folder Filter is listed, tick it and click **Update**.
4. Reload the page in your browser.

**By hand:** delete the old `sceneFolderFilter` folder and follow the steps under [By hand](#by-hand) again.

Your favorites stay. The [changelog](https://github.com/hashionable/stash-plugins/blob/main/CHANGELOG.md) says what is new.

## Uninstall

Favorites are not removed with the plugin. If you do not want to keep them, first click the star of each favorite in the pop-up.

- **From the library:** open **Settings > Plugins**. Under **Installed Plugins**, tick **Scene Folder Filter** and click **Uninstall**.
- **By hand:** delete the `sceneFolderFilter` folder that you copied. Then click **Reload plugins** in **Settings > Plugins**.

Then reload the page in your browser.

## What it saves

The plugin talks only to your own Stash. It never changes scenes or files. The only thing it saves is the list of favorites. The list is in Stash's own settings, in `config.yml` under `sceneFolderFilter`.

As with any change to Stash's settings, Stash then writes its whole `config.yml` again. Comments in that file, and edits that you make by hand while Stash runs, can be lost.

## Limits

- The button is only on the main Scenes page, not on the scene lists of performers, studios, tags or groups.
- While you have scenes selected, the button is hidden, as the search box is.
- You can choose one folder at a time. Subfolders are always included.
- The list has all folders that Stash knows, also those without scenes. Zip files are not listed.
- A search shows the first 100 folders it finds.
- The search ignores upper and lower case only for the letters A to Z.
- The Back button of the browser does not undo the choice of a folder. Use the x.
- Everyone who uses the same Stash shares the same favorites.
- If two browsers save a favorite at the very same moment, one of the changes can be lost.
- Stash calls its plugin support experimental. An update of Stash can break this plugin.

## Troubleshooting

### There is no folder button

1. Check that you are on the main **Scenes** page and that no scenes are selected.
2. Check in **Settings > About** that you have Stash 0.31 or later.
3. Check that Stash is not in **Troubleshooting mode**. It turns off all plugins, and a banner on every page says so. To leave it, click **Exit** in the banner. The button that turns it on is at the bottom left of **Settings**.
4. Open **Settings > Plugins** and click **Reload plugins**. Check that Scene Folder Filter is in the list of plugins and is not disabled.
5. Go back to the Scenes page and reload it with Ctrl+F5 (on a Mac, Cmd+Shift+R).
6. Still nothing? Press F12 and open the **Console** tab. Look for a message that starts with "Scene Folder Filter". It says what is wrong. Include it if you [open an issue](https://github.com/hashionable/stash-plugins/issues).

### A folder is missing from the list

Stash knows only folders that it has scanned. Run **Scan** in **Settings > Tasks**. When it is done, open the pop-up again.

### A favorite is gray

Stash no longer knows a folder at that place, for example because it was renamed, moved or deleted. Click its star to remove it. If the folder is now somewhere else, scan your library and add it again there.

### The folder names are not those on my server

With Docker, Stash sees your folders under the names they have inside the container. A folder that is `/srv/videos` on your server can be `/data` in Stash. The plugin shows the names that Stash uses.

## License

[MIT](https://github.com/hashionable/stash-plugins/blob/main/LICENSE)
