# Changelog

What changed in each plugin, newest first. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), with a section for each plugin.

## Random Sort

### 0.1.2 - 2026-12-24

#### Changed

- The sorting has a fixed width on each page, wide enough for its longest name. The toolbar no longer moves when the order changes to random.

### 0.1.1 - 2026-12-24

#### Fixed

- The toolbar no longer jumps while a new random order loads.

### 0.1.0 - 2026-12-24

#### Added

- An R button between the filter button and the sorting on the Scenes, Images and Galleries pages. It sorts randomly, and every further click gives a new random order.

## Duplicate Review

### 0.2.2 - 2026-12-24

#### Added

- A **Files** row with the number of files in each scene. It is no longer under **Other**.

#### Changed

- Only the highest value has an arrow.
- The table is in the left half, and the paths are in the right half.
- Each title is centered below its picture.

### 0.2.1 - 2026-12-24

#### Added

- The merge window shows the letter of each copy, and an arrow from the source to the destination.

#### Changed

- Sets of two have the same layout as larger sets.
- All values and paths are plain text. Each letter is shown once, with all files of that copy.
- A copy with several files says "3 files in this scene".

### 0.2.0 - 2026-12-24

#### Added

- A **Folder** row in the Scene Duplicate Checker that filters the list by folder.
- A **Review** button in every row. It opens the copies of a set side by side, with their differences marked.
- **Play all**, which plays all copies in step.
- **Merge** and **Delete** in the review view, through Stash's own windows.

## Scene Folder Filter

### 0.1.2 - 2026-12-24

#### Changed

- While a folder is chosen, the pop-up opens at that folder, with the folders it is in already open. Before, it always started at the top with everything closed.

### 0.1.1 - 2026-12-24

#### Changed

- The folder button is now to the right of the search box.
- The pop-up is wider, and wider still while you search, so that long names and the places of folders can be read.
- Top-level folders have no star. If you starred one earlier, it stays in your favorites until you remove it there.

### 0.1.0 - 2026-12-24

#### Added

- A folder button to the left of the search box on the Scenes page. It filters by a folder and its subfolders.
- An x beside the button that clears the folder and keeps the search, sorting and other filters.
- Favorite folders at the top of the pop-up, saved in Stash.
- A search box that finds folders at all levels.
