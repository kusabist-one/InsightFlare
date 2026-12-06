/*
 * Kusabist Insight heatmap viewer. Loaded by the tag when the page is opened
 * with a view token (#ih=...). Draws the recorded clicks and scroll depth over
 * the page as it is laid out right now, so the picture always matches the
 * window size being looked at.
 */
(function () {
  var ENDPOINT = "__ENDPOINT__";
  var token = window.__insightHeatmapToken;
  if (!token || window.__insightHeatmapViewer) return;
  window.__insightHeatmapViewer = true;

  var state = { days: 30, mode: "element", data: null, error: null };
  var MAX_BOXES = 40;
  var MAX_LIST = 12;
  var path = location.pathname.replace(/\/+$/, "") || "/";
  var deviceLabels = { mobile: "スマートフォン", tablet: "タブレット", desktop: "パソコン" };

  function device() {
    var w = window.innerWidth;
    return w < 768 ? "mobile" : w < 1024 ? "tablet" : "desktop";
  }
  function pageSize() {
    var root = document.documentElement;
    var body = document.body;
    return {
      width: Math.max(root.scrollWidth, body.scrollWidth, root.clientWidth),
      height: Math.max(root.scrollHeight, body.scrollHeight, root.clientHeight),
    };
  }

  // ── Layers ────────────────────────────────────────────────────────────
  var layer = document.createElement("div");
  layer.style.cssText = "position:absolute;left:0;top:0;pointer-events:none;z-index:2147483646;overflow:hidden";
  // Dims the page so that the marks stand out on any design, light or dark.
  var veil = document.createElement("div");
  veil.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;background:rgba(6,10,18,.5)";
  var canvas = document.createElement("canvas");
  canvas.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%;opacity:.92";
  var boxes = document.createElement("div");
  boxes.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%";
  var bands = document.createElement("div");
  bands.style.cssText = "position:absolute;left:0;top:0;width:100%;height:100%";
  layer.appendChild(veil);
  layer.appendChild(canvas);
  layer.appendChild(boxes);
  layer.appendChild(bands);

  var host = document.createElement("div");
  host.style.cssText = "position:fixed;left:12px;right:12px;bottom:12px;z-index:2147483647;display:flex;justify-content:center;pointer-events:none";
  var shadow = host.attachShadow({ mode: "open" });
  // Sites with a strict Content-Security-Policy refuse <style> elements and
  // style="" attributes, but allow styles set through script objects.
  var sheet = new CSSStyleSheet();
  sheet.replaceSync(
    ".bar{pointer-events:auto;font:13px/1.5 system-ui,-apple-system,'Hiragino Sans','Noto Sans JP',sans-serif;color:#fafafa;background:#171717;border:1px solid #404040;border-radius:10px;padding:10px 14px;display:flex;flex-wrap:wrap;gap:8px 14px;align-items:center;max-width:920px;box-shadow:0 6px 24px rgba(0,0,0,.35)}" +
    "b{color:#70bffe;font-weight:600}.muted{color:#a1a1a1}" +
    "button,select{font:inherit;color:#fafafa;background:#262626;border:1px solid #525252;border-radius:6px;padding:3px 10px;cursor:pointer}" +
    "button[aria-pressed=true]{background:#01659e;border-color:#4aacf3}" +
    "button:focus-visible,select:focus-visible{outline:2px solid #70bffe;outline-offset:1px}" +
    ".err{color:#fe8b83}" +
    ".panel{pointer-events:auto;position:fixed;right:12px;top:12px;width:min(300px,calc(100vw - 24px));max-height:calc(100vh - 110px);overflow:auto;font:13px/1.5 system-ui,-apple-system,'Hiragino Sans','Noto Sans JP',sans-serif;color:#fafafa;background:#171717;border:1px solid #404040;border-radius:10px;padding:10px;box-shadow:0 6px 24px rgba(0,0,0,.35)}" +
    ".panel[hidden]{display:none}.panel h2{font-size:12px;font-weight:500;color:#a1a1a1;margin:0 4px 6px}" +
    ".panel ol{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}" +
    ".row{width:100%;display:grid;grid-template-columns:22px 1fr auto;gap:8px;align-items:center;text-align:left;border:0;background:transparent;padding:5px 4px;position:relative;overflow:hidden}" +
    ".row:hover{background:#262626}.row .fill{position:absolute;left:0;top:0;bottom:0;background:rgba(74,172,243,.22);pointer-events:none}" +
    ".row .rank{position:relative;display:inline-grid;place-items:center;width:20px;height:20px;border-radius:50%;font-size:11px;font-weight:700;color:#04121c}" +
    ".row .name{position:relative;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.row .n{position:relative;font-variant-numeric:tabular-nums;color:#d4d4d4;white-space:nowrap}" +
    ".note{color:#a1a1a1;font-size:12px;margin:8px 4px 0}",
  );
  shadow.adoptedStyleSheets = [sheet];
  shadow.innerHTML =
    '<div class="bar" role="region" aria-label="ヒートマップ">' +
    "<b>ヒートマップ</b>" +
    '<span><button id="element" aria-pressed="true">押された場所</button> <button id="click" aria-pressed="false">ヒート</button> <button id="scroll" aria-pressed="false">スクロール</button></span>' +
    '<label>期間 <select id="days"><option value="7">7日</option><option value="30" selected>30日</option><option value="90">90日</option></select></label>' +
    '<span id="stats" class="muted">読み込んでいます…</span>' +
    '<button id="close">閉じる</button>' +
    "</div>" +
    '<aside class="panel" id="panel" hidden aria-label="よく押された場所"><h2>よく押された場所</h2><ol id="list"></ol><p class="note" id="note"></p></aside>';
  var $ = function (id) {
    return shadow.getElementById(id);
  };

  // ── Data ──────────────────────────────────────────────────────────────
  function load() {
    state.data = null;
    state.error = null;
    render();
    var url =
      ENDPOINT + "/api/view?path=" + encodeURIComponent(path) + "&device=" + device() + "&days=" + state.days + "&t=" + encodeURIComponent(token);
    fetch(url)
      .then(function (response) {
        if (response.status === 401) throw new Error("表示用のリンクの期限が切れました。ダッシュボードから開き直してください。");
        if (!response.ok) throw new Error("データを読めませんでした（" + response.status + "）。");
        return response.json();
      })
      .then(function (data) {
        state.data = data;
        state.loadedFor = device();
        render();
      })
      .catch(function (error) {
        state.error = String(error.message || error);
        render();
      });
  }

  // ── Drawing ───────────────────────────────────────────────────────────
  function drawClicks(size) {
    // Half resolution is plenty for blurred spots and keeps tall pages cheap.
    var scale = Math.min(0.5, 12000 / size.height, 4000 / size.width);
    canvas.width = Math.max(1, Math.round(size.width * scale));
    canvas.height = Math.max(1, Math.round(size.height * scale));
    var ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, canvas.width, canvas.height);

    var points = [];
    var missing = 0;
    var max = 0;
    var rects = {};
    state.data.clicks.forEach(function (row) {
      var selector = row[0];
      if (!(selector in rects)) {
        var el = null;
        try {
          el = document.querySelector(selector);
        } catch (error) {
          el = null;
        }
        var rect = el ? el.getBoundingClientRect() : null;
        rects[selector] = rect && rect.width && rect.height ? rect : null;
      }
      var r = rects[selector];
      if (!r) {
        missing += row[3];
        return;
      }
      points.push([
        (r.left + window.scrollX + ((row[1] + 0.5) / 10) * r.width) * scale,
        (r.top + window.scrollY + ((row[2] + 0.5) / 10) * r.height) * scale,
        row[3],
      ]);
      if (row[3] > max) max = row[3];
    });

    var radius = Math.max(10, 34 * scale);
    points.forEach(function (p) {
      var gradient = ctx.createRadialGradient(p[0], p[1], 0, p[0], p[1], radius);
      var alpha = Math.max(0.3, Math.min(1, p[2] / max));
      gradient.addColorStop(0, "rgba(0,0,0," + alpha + ")");
      gradient.addColorStop(1, "rgba(0,0,0,0)");
      ctx.fillStyle = gradient;
      ctx.fillRect(p[0] - radius, p[1] - radius, radius * 2, radius * 2);
    });

    // Turn the accumulated darkness into colour: blue (few) to red (many).
    if (points.length) {
      var image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      var px = image.data;
      for (var i = 0; i < px.length; i += 4) {
        var a = px[i + 3];
        if (!a) continue;
        var t = a / 255;
        px[i] = t < 0.5 ? 0 : Math.round(510 * (t - 0.5));
        px[i + 1] = t < 0.5 ? Math.round(420 * t) : Math.round(210 * (1 - (t - 0.5) * 2) + 45);
        px[i + 2] = t < 0.5 ? 255 - Math.round(300 * t) : Math.round(105 * (1 - (t - 0.5) * 2));
        px[i + 3] = Math.min(255, 70 + a);
      }
      ctx.putImageData(image, 0, 0);
    }
    return missing;
  }

  // Blue (few) to red (many), the same scale as the heat spots.
  function heatColor(t) {
    var r = t < 0.5 ? Math.round(74 + 362 * t) : 255;
    var g = t < 0.5 ? Math.round(172 + 60 * t) : Math.round(202 - 260 * (t - 0.5));
    var b = t < 0.5 ? Math.round(243 - 380 * t) : Math.round(53 - 20 * (t - 0.5));
    return "rgb(" + r + "," + g + "," + b + ")";
  }

  // What the element says on the page being looked at. Read here, in the
  // viewer's own browser; the tag never collects text.
  function nameOf(el) {
    var text = (el.getAttribute("aria-label") || el.innerText || el.getAttribute("alt") || el.getAttribute("placeholder") || "").replace(/\s+/g, " ").trim();
    if (!text) {
      var image = el.querySelector && el.querySelector("img[alt]");
      text = image ? image.getAttribute("alt") : "";
    }
    var kinds = { a: "リンク", button: "ボタン", input: "入力欄", select: "選択欄", textarea: "入力欄", img: "画像", label: "ラベル", summary: "開閉" };
    var kind = kinds[el.tagName.toLowerCase()] || "";
    if (!text) return kind || "（文字のない場所）";
    if (text.length > 28) text = text.slice(0, 27) + "…";
    return kind ? text + "（" + kind + "）" : text;
  }

  function elementTotals() {
    var bySelector = {};
    state.data.clicks.forEach(function (row) {
      bySelector[row[0]] = (bySelector[row[0]] || 0) + row[3];
    });
    return Object.keys(bySelector)
      .map(function (selector) {
        return { selector: selector, n: bySelector[selector] };
      })
      .sort(function (a, b) {
        return b.n - a.n;
      });
  }

  function drawElements() {
    boxes.textContent = "";
    var list = $("list");
    list.textContent = "";
    var total = state.data.totalClicks || 0;
    var found = [];
    var missing = 0;
    elementTotals().forEach(function (item) {
      var el = null;
      try {
        el = document.querySelector(item.selector);
      } catch (error) {
        el = null;
      }
      var rect = el ? el.getBoundingClientRect() : null;
      if (!rect || !rect.width || !rect.height) {
        missing += item.n;
        return;
      }
      found.push({ el: el, rect: rect, n: item.n });
    });
    var max = found.length ? found[0].n : 1;
    var placed = [];
    found.slice(0, MAX_BOXES).forEach(function (item, index) {
      var color = heatColor(item.n / max);
      var share = total ? Math.round((item.n / total) * 100) : 0;
      var box = document.createElement("div");
      box.style.cssText =
        "position:absolute;box-sizing:border-box;border:2px solid " + color + ";border-radius:4px;background:rgba(255,255,255,.06);" +
        "left:" + (item.rect.left + window.scrollX) + "px;top:" + (item.rect.top + window.scrollY) + "px;width:" + item.rect.width + "px;height:" + item.rect.height + "px";
      var label = index + 1 + "位 · " + item.n + "回" + (share ? "（" + share + "%）" : "");
      // The label sits above its box; when that spot is off the page or already
      // taken by a neighbour's label, it moves down until it is free.
      var width = 14 + label.length * 11;
      var left = Math.max(2, item.rect.left + window.scrollX - 2);
      var top = Math.max(2, item.rect.top + window.scrollY - 22);
      var overlaps = function (other) {
        return left < other.left + other.width + 4 && other.left < left + width + 4 && top < other.top + 22 && other.top < top + 22;
      };
      for (var tries = 0; tries < 12 && placed.some(overlaps); tries++) top += 22;
      placed.push({ left: left, top: top, width: width });
      var badge = document.createElement("span");
      badge.style.cssText =
        "position:absolute;white-space:nowrap;font:700 12px/20px system-ui,sans-serif;color:#04121c;border-radius:4px;padding:0 7px;" +
        "left:" + left + "px;top:" + top + "px;background:" + color;
      badge.textContent = label;
      boxes.appendChild(box);
      boxes.appendChild(badge);

      if (index >= MAX_LIST) return;
      var entry = document.createElement("li");
      var row = document.createElement("button");
      row.className = "row";
      var fill = document.createElement("span");
      fill.className = "fill";
      fill.style.width = Math.round((item.n / max) * 100) + "%";
      var rank = document.createElement("span");
      rank.className = "rank";
      rank.style.background = color;
      rank.textContent = index + 1;
      var name = document.createElement("span");
      name.className = "name";
      name.textContent = nameOf(item.el);
      var count = document.createElement("span");
      count.className = "n";
      count.textContent = item.n + "回" + (share ? " · " + share + "%" : "");
      row.appendChild(fill);
      row.appendChild(rank);
      row.appendChild(name);
      row.appendChild(count);
      row.addEventListener("click", function () {
        item.el.scrollIntoView({ behavior: "smooth", block: "center" });
        box.animate([{ boxShadow: "0 0 0 0 rgba(255,255,255,.9)" }, { boxShadow: "0 0 0 14px rgba(255,255,255,0)" }], { duration: 900, iterations: 2 });
      });
      entry.appendChild(row);
      list.appendChild(entry);
    });
    var notes = [];
    if (found.length > MAX_LIST) notes.push("ほか " + (found.length - MAX_LIST) + " か所");
    if (missing) notes.push("今のページにない場所 " + missing + " 回");
    $("note").textContent = notes.join(" · ");
    $("note").hidden = !notes.length;
    return { places: found.length, missing: missing };
  }

  function drawScroll(size) {
    var total = state.data.scroll.reduce(function (sum, n) {
      return sum + n;
    }, 0);
    bands.textContent = "";
    if (total) {
      var reached = total;
      for (var bucket = 0; bucket <= 20; bucket++) {
        // Share of page views whose deepest point was at or below this line.
        if (bucket > 0) reached -= state.data.scroll[bucket - 1];
        if (bucket % 2 !== 0 || bucket === 0) continue;
        var percent = Math.round((reached / total) * 100);
        var line = document.createElement("div");
        line.style.cssText =
          "position:absolute;left:0;right:0;top:" + ((bucket / 20) * size.height - 1) + "px;border-top:2px dashed rgba(74,172,243,.95)";
        var label = document.createElement("span");
        label.style.cssText =
          "position:absolute;right:8px;top:-26px;font:600 12px/1.6 system-ui,sans-serif;color:#fff;background:#01659e;border-radius:4px;padding:1px 8px";
        label.textContent = "ここまで見た人 " + percent + "%（ページの " + bucket * 5 + "%）";
        line.appendChild(label);
        bands.appendChild(line);
      }
    }
    return total;
  }

  function render() {
    var size = pageSize();
    layer.style.width = size.width + "px";
    layer.style.height = size.height + "px";
    ["element", "click", "scroll"].forEach(function (mode) {
      $(mode).setAttribute("aria-pressed", String(state.mode === mode));
    });
    canvas.style.display = state.mode === "click" ? "" : "none";
    boxes.style.display = state.mode === "element" ? "" : "none";
    bands.style.display = state.mode === "scroll" ? "" : "none";
    veil.style.display = state.mode === "scroll" || !state.data ? "none" : "";
    $("panel").hidden = !(state.mode === "element" && state.data && state.data.totalClicks);
    var stats = $("stats");
    stats.className = state.error ? "err" : "muted";
    if (state.error) {
      stats.textContent = state.error;
      return;
    }
    if (!state.data) {
      stats.textContent = "読み込んでいます…";
      return;
    }
    var text = deviceLabels[device()] + "の幅 · 表示 " + state.data.views + " 回";
    if (state.mode === "element") {
      var result = drawElements();
      text += " · クリック " + state.data.totalClicks + " 回 · " + result.places + " か所";
      if (!state.data.totalClicks) text += " · この条件のクリックは、まだありません";
    } else if (state.mode === "click") {
      var missing = drawClicks(size);
      text += " · クリック " + state.data.totalClicks + " 回";
      if (missing) text += "（今のページにない場所 " + missing + " 回）";
      if (!state.data.totalClicks) text += " · この条件のクリックは、まだありません";
    } else if (!drawScroll(size)) {
      text += " · この条件の記録は、まだありません";
    }
    stats.textContent = text;
  }

  // ── Wiring ────────────────────────────────────────────────────────────
  $("element").addEventListener("click", function () {
    state.mode = "element";
    render();
  });
  $("click").addEventListener("click", function () {
    state.mode = "click";
    render();
  });
  $("scroll").addEventListener("click", function () {
    state.mode = "scroll";
    render();
  });
  $("days").addEventListener("change", function (event) {
    state.days = Number(event.target.value);
    load();
  });
  $("close").addEventListener("click", function () {
    layer.remove();
    host.remove();
    history.replaceState(null, "", location.pathname + location.search);
  });
  var timer = null;
  window.addEventListener("resize", function () {
    clearTimeout(timer);
    timer = setTimeout(function () {
      // A different width class has its own data; the same class only needs redrawing.
      if (state.loadedFor && state.loadedFor !== device()) load();
      else render();
    }, 250);
  });

  function start() {
    document.body.appendChild(layer);
    document.body.appendChild(host);
    // Let late layout (fonts, images) settle before measuring.
    setTimeout(load, 300);
    window.addEventListener("load", function () {
      setTimeout(render, 300);
    });
  }
  if (document.body) start();
  else document.addEventListener("DOMContentLoaded", start);
})();
