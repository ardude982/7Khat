/* Landing page behaviour: station autocomplete, quick hubs, line rows, form checks. */
(function () {
  "use strict";

  var form = document.getElementById("routeForm");
  if (!form) return;

  var faDigits = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];
  var LINE_COLORS = {
    1: "#e5484d",
    2: "#4a6fd4",
    3: "#35b6d9",
    4: "#9b59b6",
    5: "#3ecf8e",
    6: "#e07a9a",
    7: "#7d6bd9"
  };

  var stations = Array.isArray(window.METRO_STATIONS) ? window.METRO_STATIONS.slice() : [];
  var stationLines = window.METRO_STATION_LINES || {};
  var lines = Array.isArray(window.METRO_LINES) ? window.METRO_LINES : [];

  function toFa(value) {
    return String(value).replace(/\d/g, function (digit) {
      return faDigits[Number(digit)];
    });
  }

  // fold Persian spelling variants so the search is forgiving
  function normalize(value) {
    return String(value)
      .replace(/[\u064B-\u065F\u0670]/g, "")
      .replace(/\u064A/g, "\u06CC")
      .replace(/\u0643/g, "\u06A9")
      .replace(/[\u200C\u200D\u200E\u200F]/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .toLowerCase();
  }

  // default suggestions: the busiest interchanges in the network
  var hubs = stations
    .filter(function (name) {
      return stationLines[name] && stationLines[name].length > 1;
    })
    .sort(function (a, b) {
      return stationLines[b].length - stationLines[a].length ||
        a.localeCompare(b, "fa");
    })
    .slice(0, 8);

  var errorBox = document.getElementById("formError");
  var errorText = document.getElementById("formErrorText");

  function showError(message, focusEl) {
    errorText.textContent = message;
    errorBox.hidden = false;
    if (focusEl) focusEl.focus();
  }

  function hideError() {
    errorBox.hidden = true;
  }

  /* ---------------- autocomplete ---------------- */
  var controllers = [];

  function makeCombobox(inputId, listId) {
    var input = document.getElementById(inputId);
    var list = document.getElementById(listId);
    if (!input || !list) return null;

    var state = { items: [], active: -1 };

    function render(names, label) {
      state.items = names;
      state.active = -1;
      list.textContent = "";

      if (!names.length) {
        input.setAttribute("aria-expanded", "false");
        var empty = document.createElement("p");
        empty.className = "suggest-empty";
        empty.setAttribute("role", "presentation");
        empty.textContent = "ایستگاهی با این نام پیدا نشد.";
        list.appendChild(empty);
        list.classList.add("open");
        return;
      }

      input.setAttribute("aria-expanded", "true");

      if (label) {
        var head = document.createElement("div");
        head.className = "suggest-label";
        head.setAttribute("role", "presentation");
        head.textContent = label;
        list.appendChild(head);
      }

      names.forEach(function (name, index) {
        var item = document.createElement("div");
        item.className = "suggest-item";
        item.setAttribute("role", "option");
        item.setAttribute("aria-selected", "false");
        item.id = listId + "-opt-" + index;
        item.dataset.index = String(index);

        var nameEl = document.createElement("span");
        nameEl.className = "suggest-name";
        nameEl.textContent = name;
        item.appendChild(nameEl);

        var ids = stationLines[name] || [];
        if (ids.length) {
          var pills = document.createElement("span");
          pills.className = "pills";
          ids.forEach(function (id) {
            var pill = document.createElement("span");
            pill.className = "pill";
            pill.style.background = LINE_COLORS[id] || "#999";
            pills.appendChild(pill);
          });
          item.appendChild(pills);
        }

        item.addEventListener("mousedown", function (event) {
          event.preventDefault();
          pick(index);
        });

        list.appendChild(item);
      });

      list.classList.add("open");
    }

    function close() {
      list.classList.remove("open");
      list.textContent = "";
      state.items = [];
      state.active = -1;
      input.setAttribute("aria-expanded", "false");
      input.removeAttribute("aria-activedescendant");
    }

    function highlight(index) {
      var nodes = list.querySelectorAll(".suggest-item");
      if (!nodes.length) return;
      if (index < 0) index = nodes.length - 1;
      if (index >= nodes.length) index = 0;
      state.active = index;
      nodes.forEach(function (node, i) {
        node.classList.toggle("hi", i === index);
        node.setAttribute("aria-selected", i === index ? "true" : "false");
      });
      input.setAttribute("aria-activedescendant", listId + "-opt-" + index);
      var node = nodes[index];
      if (node && node.scrollIntoView) {
        node.scrollIntoView({ block: "nearest" });
      }
    }

    function pick(index) {
      var name = state.items[index];
      if (!name) return;
      input.value = name;
      close();
      syncClear();
      hideError();
      input.focus();
    }

    function search(query) {
      var q = normalize(query);
      if (!q) {
        render(hubs, "ایستگاه‌های مشترک");
        return;
      }
      var starts = [];
      var contains = [];
      stations.forEach(function (name) {
        var flat = normalize(name);
        if (flat.indexOf(q) === 0) starts.push(name);
        else if (flat.indexOf(q) > -1) contains.push(name);
      });
      var results = starts.concat(contains).slice(0, 8);
      render(results, "نتیجه جست‌وجو");
    }

    input.addEventListener("focus", function () {
      search(input.value);
    });

    input.addEventListener("input", function () {
      hideError();
      syncClear();
      search(input.value);
    });

    input.addEventListener("keydown", function (event) {
      var open = list.classList.contains("open");
      if (event.key === "ArrowDown") {
        event.preventDefault();
        if (!open) search(input.value);
        else highlight(state.active + 1);
      } else if (event.key === "ArrowUp") {
        event.preventDefault();
        if (!open) search(input.value);
        else highlight(state.active - 1);
      } else if (event.key === "Escape") {
        close();
      } else if (event.key === "Enter" && open && state.items.length) {
        event.preventDefault();
        pick(state.active > -1 ? state.active : 0);
      } else if (event.key === "Tab") {
        close();
      }
    });

    input.addEventListener("blur", function () {
      window.setTimeout(close, 130);
    });

    var clearBtn = form.querySelector('[data-clear="' + inputId + '"]');
    function syncClear() {
      if (clearBtn) clearBtn.classList.toggle("show", input.value.length > 0);
    }
    if (clearBtn) {
      clearBtn.addEventListener("click", function () {
        input.value = "";
        syncClear();
        hideError();
        input.focus();
        search("");
      });
    }

    document.addEventListener("click", function (event) {
      if (!input.contains(event.target) && !list.contains(event.target) && !(clearBtn && clearBtn.contains(event.target))) {
        close();
      }
    });

    syncClear();
    return { input: input, close: close, syncClear: syncClear, open: function () { search(input.value); } };
  }

  var fromBox = makeCombobox("fromInput", "fromList");
  var toBox = makeCombobox("toInput", "toList");
  if (fromBox) controllers.push(fromBox);
  if (toBox) controllers.push(toBox);

  var fromInput = document.getElementById("fromInput");
  var toInput = document.getElementById("toInput");

  var startLink = document.querySelector('[data-focus-input="fromInput"]');
  if (startLink) {
    startLink.addEventListener("click", function (event) {
      event.preventDefault();
      event.stopPropagation();
      if (!fromBox) return;
      fromInput.focus({ preventScroll: true });
      form.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
        block: "center"
      });
    });
  }

  /* ---------------- quick hubs ---------------- */
  var quickList = document.getElementById("quickHubs");
  if (quickList) {
    hubs.slice(0, 4).forEach(function (name) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "quick-chip";
      chip.textContent = name;
      chip.setAttribute("aria-label", "انتخاب " + name + " به عنوان مبدأ");
      chip.addEventListener("click", function () {
        if (!fromBox) return;
        fromInput.value = name;
        fromBox.syncClear();
        hideError();
        fromInput.focus();
        fromBox.open();
      });
      quickList.appendChild(chip);
    });
  }

  var swapBtn = document.getElementById("swapBtn");
  if (swapBtn) {
    swapBtn.addEventListener("click", function () {
      var value = fromInput.value;
      fromInput.value = toInput.value;
      toInput.value = value;
      hideError();
      controllers.forEach(function (c) { c.syncClear(); c.close(); });
      fromInput.focus();
    });
  }

  form.addEventListener("submit", function (event) {
    var from = fromInput.value.trim();
    var to = toInput.value.trim();

    if (!from || !to) {
      event.preventDefault();
      showError("لطفاً ایستگاه مبدأ و مقصد را وارد کنید.", !from ? fromInput : toInput);
      return;
    }

    if (normalize(from) === normalize(to)) {
      event.preventDefault();
      showError("مبدأ و مقصد نمی‌توانند یکسان باشند.", toInput);
      return;
    }

    hideError();
    // valid: the browser sends ?from=...&to=... to app.html
  });

  /* ---------------- line rows ---------------- */
  function stationCount(lineId) {
    var total = 0;
    Object.keys(stationLines).forEach(function (name) {
      var ids = stationLines[name] || [];
      if (ids.indexOf(lineId) > -1) total += 1;
    });
    return total;
  }

  var linesGrid = document.getElementById("linesGrid");
  if (linesGrid && lines.length) {
    linesGrid.textContent = "";
    lines.forEach(function (line) {
      var card = document.createElement("a");
      card.className = "line-row";
      card.href = "app.html?tab=lines";
      card.style.setProperty("--c", LINE_COLORS[line.id] || "#ffd400");

      var count = stationCount(line.id);
      var label = "خط " + toFa(line.id) + "، " + line.from + " تا " + line.to +
        (count ? "، " + toFa(count) + " ایستگاه" : "");
      card.setAttribute("aria-label", label);

      var num = document.createElement("span");
      num.className = "line-num";
      num.textContent = toFa(line.id);
      card.appendChild(num);

      var body = document.createElement("span");
      body.className = "line-body";


      var route = document.createElement("span");
      route.className = "line-route";
      route.textContent = line.from + " ← " + line.to;
      body.appendChild(route);

      card.appendChild(body);

      if (count) {
        var countEl = document.createElement("span");
        countEl.className = "line-count";
        countEl.textContent = toFa(count) + " ایستگاه";
        card.appendChild(countEl);
      }

      var arrow = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      arrow.setAttribute("class", "icon");
      arrow.setAttribute("aria-hidden", "true");
      var use = document.createElementNS("http://www.w3.org/2000/svg", "use");
      use.setAttribute("href", "#i-arrow-left");
      arrow.appendChild(use);
      card.appendChild(arrow);

      linesGrid.appendChild(card);
    });
  }

  /* ---------------- section heading reveal ---------------- */
  var heads = document.querySelectorAll(".section-head");
  if ("IntersectionObserver" in window && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
    var headObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add("in");
          headObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.2, rootMargin: "0px 0px -50px 0px" });
    heads.forEach(function (head) { headObserver.observe(head); });
  } else {
    heads.forEach(function (head) { head.classList.add("in"); });
  }

  /* ---------------- rail dot range ---------------- */
  (function () {
    var band = document.querySelector(".skyline");
    var azadi = document.querySelector(".tower-azadi");
    var milad = document.querySelector(".tower-milad");
    var dot = document.querySelector(".rail-dot");
    if (!band || !azadi || !milad || !dot) return;

    function place() {
      var b = band.getBoundingClientRect();
      var from = azadi.getBoundingClientRect().right - b.left + 16;
      var to = milad.getBoundingClientRect().left - b.left - 16;
      if (!(to - from > 48)) {
        from = b.width * 0.36;
        to = b.width * 0.64;
      }
      dot.style.setProperty("--from", from + "px");
      dot.style.setProperty("--to", to + "px");
      dot.style.animation = "none";
      void dot.offsetWidth;
      dot.style.animation = "";
    }

    place();
    window.addEventListener("load", place);
    window.addEventListener("resize", place);
  })();

  /* ---------------- back to top ---------------- */
  var toTop = document.getElementById("toTop");
  if (toTop) {
    var reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    var toggleTop = function () {
      toTop.classList.toggle("show", window.scrollY > 460);
    };
    toggleTop();
    window.addEventListener("scroll", toggleTop, { passive: true });
    toTop.addEventListener("click", function () {
      window.scrollTo({ top: 0, behavior: reduceMotion.matches ? "auto" : "smooth" });
    });
  }

  /* ---------------- cursor particles ---------------- */
  (function () {
    var canvas = document.getElementById("cursorParticles");
    if (!canvas) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    if (!window.matchMedia("(hover:hover) and (pointer:fine)").matches) return;
    var ctx = canvas.getContext("2d");
    if (!ctx) return;

    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var parts = [];
    var raf = null;
    var W = 0;
    var H = 0;
    var max = 52;
    var pointer = { x: 0, y: 0 };

    // use the canvas box, not innerWidth: the scrollbar must not shift the dots
    function resize() {
      W = canvas.clientWidth;
      H = canvas.clientHeight;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    resize();
    window.addEventListener("resize", resize);

    function spawn(x, y) {
      var count = 1;
      while (count-- && parts.length < max) {
        var angle = Math.random() * Math.PI * 2;
        var speed = Math.random() * 0.9 + 0.15;
        parts.push({
          x: x,
          y: y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 0.1,
          r: Math.random() * 1.3 + 0.55,
          life: 1,
          decay: 0.018 + Math.random() * 0.01
        });
      }
    }

    function tick() {
      ctx.clearRect(0, 0, W, H);

      for (var i = parts.length - 1; i >= 0; i--) {
        var p = parts[i];
        p.vx *= 0.985;
        p.vy = p.vy * 0.985 + 0.008;
        p.x += p.vx;
        p.y += p.vy;
        p.life -= p.decay;
        if (p.life <= 0) {
          parts.splice(i, 1);
          continue;
        }
        var radius = Math.max(p.r * p.life, 0.2);
        var alpha = p.life * 0.42;
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius * 2.4, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255,212,0," + (alpha * 0.15).toFixed(3) + ")";
        ctx.fill();
        ctx.beginPath();
        ctx.arc(p.x, p.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255,255,255," + (alpha * 0.88).toFixed(3) + ")";
        ctx.fill();
      }

      if (parts.length) {
        raf = window.requestAnimationFrame(tick);
      } else {
        raf = null;
        ctx.clearRect(0, 0, W, H);
      }
    }

    window.addEventListener("pointermove", function (event) {
      pointer.x = event.clientX;
      pointer.y = event.clientY;
      spawn(pointer.x, pointer.y);
      if (!raf) raf = window.requestAnimationFrame(tick);
    }, { passive: true });
  })();
})();
