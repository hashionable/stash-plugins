// The facts of a set's copies in one table, and the paths of their files below it.
(function () {
  "use strict";

  const { copyLetter, compareRows, comparePaths } = window.DuplicateReviewCompare;

  const NBSP = "\u00a0";

  // PluginApi is read when drawing, so this file loads whatever Stash provides.
  function h(...args) {
    return window.PluginApi.React.createElement(...args);
  }

  // For screen readers only.
  function Unseen({ children }) {
    return h("span", { className: "dr-unseen" }, children);
  }

  // A copy's letter, as it is at its picture, in the table and at its paths.
  function Badge({ index }) {
    return h("span", { className: "dr-badge" }, h(Unseen, null, "Copy "), copyLetter(index));
  }

  // --- The table ---

  // It means higher or lower, never better.
  function Arrow({ direction, amount }) {
    const [sign, word] = direction === "up" ? ["\u25b2", "highest"] : ["\u25bc", "lowest"];
    return h(
      "span",
      { className: "dr-arrow" },
      h("span", { "aria-hidden": true }, sign),
      h(Unseen, null, word),
      amount && ` ${amount}`
    );
  }

  function ValueCell({ cell: { text, emphasis, arrow }, isArrowFirst }) {
    const sign = arrow && h(Arrow, arrow);
    return h(
      "td",
      { className: `dr-value-${emphasis}` },
      isArrowFirst && sign,
      isArrowFirst && sign && " ",
      text,
      !isArrowFirst && sign && " ",
      !isArrowFirst && sign
    );
  }

  // Each entry is kept on one line if it fits, together with its comma.
  function ListCell({ cell: { own, shared, details } }) {
    const entries = [...own.map((name) => h("b", null, `+${NBSP}${name}`)), ...shared];
    const isLast = (i) => i === entries.length - 1;
    return h(
      "td",
      { className: "dr-value-same", title: details },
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

  function Row({ row: { label, isDifferent, cells }, isForTwo }) {
    const drawCell = (cell, i) =>
      cell.own
        ? h(ListCell, { key: i, cell })
        : h(ValueCell, { key: i, cell, isArrowFirst: isForTwo && i === 0 });
    const name = h(
      "th",
      { key: "name", scope: "row" },
      label,
      h(Unseen, null, isDifferent ? ", different" : ", same")
    );
    const drawn = cells.map(drawCell);
    return h(
      "tr",
      { className: isDifferent ? "dr-different" : undefined },
      isForTwo ? [drawn[0], name, drawn[1]] : [name, ...drawn]
    );
  }

  // In a narrow window the pictures are not beside each other, and the names come in sight.
  function HeadForTwo() {
    const head = (text) => h("th", { scope: "col" }, h("span", { className: "dr-head" }, text));
    return h("thead", null, h("tr", null, head("Copy A"), head("Fact"), head("Copy B")));
  }

  function HeadForMany({ count, onShowCopy }) {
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

  function PathLine({ line: { copy, parts, details } }) {
    return h(
      "li",
      null,
      h(Badge, { index: copy }),
      h(
        "span",
        null,
        h(
          "span",
          { className: "dr-path" },
          parts.map(({ text, isDifferent }, i) => h(isDifferent ? "b" : "span", { key: i }, text))
        ),
        details && h("span", { className: "dr-file" }, ` (${details})`)
      )
    );
  }

  /** onShowCopy(index) is called for a click on a copy's letter, with three copies or more. */
  function Facts({ scenes, onShowCopy }) {
    const isForTwo = scenes.length === 2;
    return h(
      "section",
      { className: "dr-facts", "aria-label": "Compare", tabIndex: 0 },
      h(
        "table",
        { className: "dr-table" },
        isForTwo ? h(HeadForTwo) : h(HeadForMany, { count: scenes.length, onShowCopy }),
        h(
          "tbody",
          null,
          compareRows(scenes).map((row) => h(Row, { key: row.label, row, isForTwo }))
        )
      ),
      h(
        "ul",
        { className: "dr-paths", "aria-label": "Paths" },
        comparePaths(scenes).map((line) =>
          h(PathLine, { key: `${line.copy}-${line.fileNumber}`, line })
        )
      )
    );
  }

  window.DuplicateReviewFacts = { Badge, Facts };
})();
