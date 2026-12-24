// The facts of a set's copies in one table, and the paths of their files next to it.
(function () {
  "use strict";

  const { copyLetter, compareRows } = window.DuplicateReviewCompare;

  const NBSP = "\u00a0";

  // PluginApi is read when drawing, so this file loads whatever Stash provides.
  function h(...args) {
    return window.PluginApi.React.createElement(...args);
  }

  // For screen readers only.
  function Unseen({ children }) {
    return h("span", { className: "dr-unseen" }, children);
  }

  // A copy's letter, as it is at its picture, in the table, at its paths and in Stash's merge window.
  function Badge({ index }) {
    return h("span", { className: "dr-badge" }, h(Unseen, null, "Copy "), copyLetter(index));
  }

  // --- The table ---

  // It means the highest, never the best.
  function Arrow() {
    return h(
      "span",
      { className: "dr-arrow" },
      h("span", { "aria-hidden": true }, "\u25b2"),
      h(Unseen, null, "highest")
    );
  }

  function ValueCell({ cell: { text, isHighest } }) {
    return h("td", null, text, isHighest && NBSP, isHighest && h(Arrow));
  }

  // A plus marks what not every copy has. "Other" has none: "+ 3 markers" would read as three more.
  // Each entry is kept on one line if it fits, together with its comma.
  function ListCell({ cell: { own, shared, details }, hasPlus }) {
    const entries = [...own.map((name) => (hasPlus ? `+${NBSP}${name}` : name)), ...shared];
    const isLast = (i) => i === entries.length - 1;
    return h(
      "td",
      { title: details },
      entries.length === 0
        ? "none"
        : h(
            "div",
            { className: "dr-entries" },
            entries.map((entry, i) =>
              h(
                window.PluginApi.React.Fragment,
                { key: i },
                h("span", null, entry, !isLast(i) && ","),
                !isLast(i) && " "
              )
            )
          )
    );
  }

  function Row({ row: { label, isDifferent, cells } }) {
    return h(
      "tr",
      { className: isDifferent ? "dr-different" : undefined },
      h("th", { scope: "row" }, label, h(Unseen, null, isDifferent ? ", different" : ", same")),
      cells.map((cell, i) =>
        cell.own
          ? h(ListCell, { key: i, cell, hasPlus: label !== "Other" })
          : h(ValueCell, { key: i, cell })
      )
    );
  }

  function Head({ count, onShowCopy }) {
    const letters = Array.from({ length: count }, (_, i) =>
      h(
        "th",
        { key: i, scope: "col" },
        h(
          "button",
          { type: "button", className: "dr-jump", title: "Go to this picture", onClick: () => onShowCopy(i) },
          h(Badge, { index: i })
        )
      )
    );
    return h("thead", null, h("tr", null, h("td"), letters));
  }

  // --- The paths ---

  // A copy's letter once, and every file of its scene.
  function Paths({ index, files }) {
    return h(
      "li",
      null,
      h(Badge, { index }),
      files.length === 0
        ? "No file"
        : h("ul", null, files.map(({ id, path }) => h("li", { key: id, className: "dr-path" }, path)))
    );
  }

  /** onShowCopy(index) is called for a click on a copy's letter in the table. */
  function Facts({ scenes, onShowCopy }) {
    return h(
      "section",
      { className: "dr-facts", "aria-label": "Compare", tabIndex: 0, style: { "--dr-count": scenes.length } },
      h(
        "div",
        { className: "dr-values" },
        h(
          "table",
          { className: "dr-table" },
          h(Head, { count: scenes.length, onShowCopy }),
          h("tbody", null, compareRows(scenes).map((row) => h(Row, { key: row.label, row })))
        )
      ),
      h(
        "ul",
        { className: "dr-paths", "aria-label": "Paths" },
        scenes.map(({ id, files }, index) => h(Paths, { key: id, index, files }))
      )
    );
  }

  window.DuplicateReviewFacts = { Badge, Facts };
})();
