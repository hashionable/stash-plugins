# Duplicate Review

Helps you work through the Scene Duplicate Checker of [Stash](https://github.com/stashapp/stash):

- Filter the list by folder.
- See the copies of a set side by side, with their differences marked.
- Play them together, then merge or delete.

![Two copies side by side, with a table of their differences](../../docs/images/duplicate-review.png)

The pictures on this page show a demo page with made-up files.

It is made for and tested with **Stash 0.32.1**. Your version is in **Settings > About**.

## Install

1. In Stash, open **Settings > Plugins**.
2. Under **Available Plugins**, click **Add source**.
3. Fill in the window and click **Confirm**:
   - **Name:** `hashionable`
   - **Source URL:** `https://hashionable.github.io/stash-plugins/index.yml`
   - **Local path:** `hashionable`
4. Click the name `hashionable` in the list to open it.
5. Tick **Duplicate Review** and click **Install**.
6. Reload the page in your browser.

**By hand:** copy the folder `plugins/duplicateReview` of [this project](https://github.com/hashionable/stash-plugins) into the `plugins` folder next to Stash's `config.yml`. Click **Reload plugins** in **Settings > Plugins**, and reload the page.

Use only one of the two ways, or Stash has the plugin twice.

## Filter by folder

Open **Settings > Tools > Scene duplicate checker**. The **Folder** row is right above the list.

![The Folder row above the list, and a Review button in every row](../../docs/images/duplicate-folder.png)

- A set is shown only if all its copies are in the folder. A note says how many sets are hidden because only some of their copies are there.
- **Include subfolders** also counts the folders below it.
- **Select Options…** works only on the sets of the chosen folder.
- Changing the folder clears all ticks.
- When a folder has no duplicates left, the list shows all folders again.

## Review a set

Click **Review** or a thumbnail.

- **Next set:** use **Previous** and **Next**, or the arrow keys. **X** or Escape closes the view.
- **Differences:** those rows are shaded. An arrow marks the highest value, which is not always the better one.
- **Several files:** a scene can hold more than one file. The **Files** row says how many, and all of them are listed. The picture and the values are those of the first file.
- **Play:** click the round button on a picture, or **Play all** to play all copies in step.
- **Scene page:** click the title below a picture.

## Merge and Delete

Both open Stash's own window. Nothing happens until you confirm there.

| Button | What it does | Files |
|---|---|---|
| **Merge** | Keeps this copy and adds the files of all the others to it. | All files stay, so this frees no disk space. |
| **Delete** | Removes this copy from Stash. | Deleted only if **Delete file (and funscript)** is ticked. |

In the merge window, the letters show which copy is which. The arrow points from the source to the copy that stays.

If a scene holds several files, **Delete** with that box ticked deletes all of them.

**Neither can be undone.** Deleted files are gone for good, unless you set a trash folder in Stash.

To keep the tags of all copies and still free space, merge first. Then open the scene, go to **File Info**, and use **Delete file** on the files you do not want.

Before a delete in the review view, the plugin checks whether another copy is still on the disk. If it finds none, it stops. It cannot always tell, for example if Stash made a transcode of the other copy. The **Delete** button in the list has no such check.

After a merge or delete, all ticks are cleared and the list is pale until Stash has searched again. In a large library that can take half a minute or more.

## Limits

- The plugin goes by what Stash knows. Scan first if you moved or changed files.
- Scenes without a perceptual hash are not found. You can make the hashes under **Settings > Tasks**, with **Generate**.
- Without scrubber sprites you see only the cover of a scene. **Generate** makes these too.
- **Play all** may not stay in step for videos that Stash has to convert while they play.
- An update of Stash can break this plugin.

## If something does not work

- **A folder is missing:** it has no complete set of duplicates. Try another **Search Accuracy**. Stash always starts with **Exact**.
- **There is no Folder row:** click **Reload plugins** in **Settings > Plugins**, then reload the page with Ctrl+F5 (on a Mac, Cmd+Shift+R).
- **"The list could not be refreshed":** click **Try again**, or reload the page.
- **Still a problem:** press F12, open **Console**, and look for "Duplicate Review". Include that message if you [open an issue](https://github.com/hashionable/stash-plugins/issues). Leave out private names.

## Uninstall

Open **Settings > Plugins**. Under **Installed Plugins**, tick **Duplicate Review** and click **Uninstall**. If you installed it by hand, delete its folder and click **Reload plugins**. Then reload the page.

## License

[MIT](https://github.com/hashionable/stash-plugins/blob/main/LICENSE)
