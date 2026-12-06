/*
 * Kusabist Insight heatmap tag. Sends where clicks landed and how far the page
 * was scrolled. It stores nothing in the browser (no cookie, no localStorage),
 * sends no identifier, and never reads text, input values or link targets.
 */
(function () {
  var ENDPOINT = "__ENDPOINT__";
  if (window.__insightHeatmap) return;
  window.__insightHeatmap = true;

  // Opened from the dashboard with a view token in the hash: show the heatmap
  // on this page instead of recording.
  var view = /^#ih=([0-9]+\.[0-9a-f]+)$/.exec(location.hash);
  if (view) {
    window.__insightHeatmapToken = view[1];
    var script = document.createElement("script");
    script.src = ENDPOINT + "/v.js";
    document.head.appendChild(script);
    return;
  }
  if (navigator.webdriver || !navigator.sendBeacon) return;

  var MAX_CLICKS = 20;
  var queue = [];
  var path = currentPath();
  var maxDepth = depth();
  var sentDepth = null;

  function currentPath() {
    var p = location.pathname.replace(/\/+$/, "");
    return p || "/";
  }

  // 0..20: how much of the page height the bottom of the window has reached, in 5 % steps.
  function depth() {
    var root = document.documentElement;
    var height = Math.max(root.scrollHeight, document.body ? document.body.scrollHeight : 0);
    if (!height) return 0;
    var reached = (window.scrollY + window.innerHeight) / height;
    return Math.max(0, Math.min(20, Math.floor(reached * 20 + 0.001)));
  }

  // A selector that finds the same element again later: from the nearest
  // stable id, or from <body>, down through nth-of-type steps.
  function selectorOf(el) {
    var parts = [];
    while (el && el.nodeType === 1 && el !== document.body && el !== document.documentElement) {
      var id = el.id;
      if (id && /^[A-Za-z][\w-]*$/.test(id) && !/\d{4,}/.test(id) && document.getElementById(id) === el) {
        parts.unshift("#" + id);
        return parts.join(">");
      }
      if (parts.length >= 12) return null;
      var index = 1;
      var sibling = el;
      while ((sibling = sibling.previousElementSibling)) {
        if (sibling.tagName === el.tagName) index++;
      }
      parts.unshift(el.tagName.toLowerCase() + ":nth-of-type(" + index + ")");
      el = el.parentElement;
    }
    if (el !== document.body) return null;
    parts.unshift("body");
    return parts.join(">");
  }

  function onClick(event) {
    var target = event.target;
    if (target && target.nodeType !== 1) target = target.parentElement;
    if (!target || !target.closest) return;
    // Clicks on the inside of a link or button count for the whole control.
    var el = target.closest('a,button,[role="button"],input,select,textarea,label,summary') || target;
    var rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    var selector = selectorOf(el);
    if (!selector || selector.length > 300) return;
    var cell = function (offset, size) {
      return Math.max(0, Math.min(9, Math.floor((offset / size) * 10)));
    };
    queue.push([selector, cell(event.clientX - rect.left, rect.width), cell(event.clientY - rect.top, rect.height)]);
    if (queue.length >= MAX_CLICKS) flush();
  }

  function flush(skipMeasure) {
    // A jump to an anchor may not have fired its scroll event yet.
    if (skipMeasure !== true) maxDepth = Math.max(maxDepth, depth());
    var depthChanged = sentDepth === null || maxDepth > sentDepth;
    if (!queue.length && !depthChanged) return;
    var body = { p: path, w: window.innerWidth, c: queue };
    if (depthChanged) {
      // The server moves this page view from the old bucket to the new one.
      body.d = maxDepth;
      if (sentDepth !== null) body.pd = sentDepth;
      sentDepth = maxDepth;
    }
    queue = [];
    try {
      navigator.sendBeacon(ENDPOINT + "/c", JSON.stringify(body));
    } catch (error) {
      /* the page must never break because of the tag */
    }
  }

  // Single-page apps change the path without loading a new page.
  function onNavigate() {
    var next = currentPath();
    if (next === path) return;
    // The document already shows the next page, so its height says nothing about the old one.
    flush(true);
    path = next;
    sentDepth = null;
    maxDepth = 0;
    setTimeout(function () {
      maxDepth = Math.max(maxDepth, depth());
    }, 500);
  }
  ["pushState", "replaceState"].forEach(function (name) {
    var original = history[name];
    history[name] = function () {
      var result = original.apply(this, arguments);
      setTimeout(onNavigate, 0);
      return result;
    };
  });
  window.addEventListener("popstate", function () {
    setTimeout(onNavigate, 0);
  });

  document.addEventListener("click", onClick, { capture: true, passive: true });
  window.addEventListener(
    "scroll",
    function () {
      var now = depth();
      if (now > maxDepth) maxDepth = now;
    },
    { passive: true },
  );
  document.addEventListener("visibilitychange", function () {
    if (document.visibilityState === "hidden") flush();
  });
  window.addEventListener("pagehide", function () {
    flush();
  });
})();
