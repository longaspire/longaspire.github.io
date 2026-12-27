(function () {
  "use strict";

  const ARCHIVE_YEAR_KEY = "2022-and-before";
  const ARCHIVE_PEPPER = "sudis-pub-archive-2022";
  const ALLOWED_INLINE_TAGS = new Set(["B", "I", "EM", "STRONG", "SUP", "SUB"]);

  let currentTypeFilter = "all";
  let currentYearFilter = "all";
  let currentSearchFilter = "";
  let recentLoaded = false;
  let recentLoading = false;
  let recentLoadPromise = null;
  let archiveRevealed = false;
  let archiveLoaded = false;
  let archiveLoading = false;
  let archiveLoadPromise = null;

  function getPublicationTypes(item) {
    const types = item.getAttribute("data-publication-types");
    if (types) {
      return types.split(",").map(function (type) { return type.trim(); }).filter(Boolean);
    }

    // Compatibility fallback for entries not yet migrated to structured data.
    return Array.from(item.querySelectorAll(".color-button-type"))
      .map(function (badge) { return badge.textContent.trim().toLowerCase(); });
  }

  function setActiveButton(buttons, value, attribute) {
    buttons.forEach(function (button) {
      const active = button.getAttribute(attribute) === value;
      button.classList.toggle("active", active);
      button.setAttribute("aria-pressed", active ? "true" : "false");
    });
  }

  function getArchiveElements() {
    const section = document.getElementById("archive-2022-section");
    if (!section) return null;
    return {
      section: section,
      yearButton: document.getElementById("filter-year-archive"),
      revealBtn: document.getElementById("archive-reveal-toggle"),
      toggle: section.querySelector(".archive-toggle"),
      titleText: section.querySelector(".archive-title-text"),
      statusHint: section.querySelector(".archive-status-hint"),
      content: document.getElementById("archive-2022-content"),
      status: document.getElementById("archive-2022-status"),
      list: document.getElementById("archive-2022-list"),
    };
  }

  function setArchiveRevealed(revealed) {
    archiveRevealed = Boolean(revealed);
    const els = getArchiveElements();
    if (!els) return;
    if (els.yearButton) {
      els.yearButton.hidden = !archiveRevealed;
    }
    els.section.hidden = !archiveRevealed;
    if (els.revealBtn) {
      els.revealBtn.setAttribute("aria-expanded", archiveRevealed ? "true" : "false");
      els.revealBtn.classList.toggle("expanded", archiveRevealed);
      const label = archiveRevealed ? "Collapse earlier years" : "Earlier years";
      els.revealBtn.setAttribute("aria-label", label);
      els.revealBtn.setAttribute("title", label);
    }
    if (!archiveRevealed) {
      setArchiveExpanded(false);
      if (currentYearFilter === ARCHIVE_YEAR_KEY) {
        currentYearFilter = "all";
      }
    }
  }

  function setArchiveExpanded(expanded) {
    const els = getArchiveElements();
    if (!els || !els.toggle || !els.content) return;
    els.toggle.setAttribute("aria-expanded", expanded ? "true" : "false");
    els.content.hidden = !expanded;
    els.section.classList.toggle("archive-collapsed", !expanded);
    if (els.statusHint) {
      els.statusHint.textContent = expanded
        ? "Click to collapse"
        : "Click to expand";
    }
  }

  function isArchiveExpanded() {
    const els = getArchiveElements();
    return Boolean(els && els.toggle && els.toggle.getAttribute("aria-expanded") === "true");
  }

  function setArchiveStatus(message) {
    const els = getArchiveElements();
    if (!els || !els.status) return;
    els.status.textContent = message || "";
    els.status.hidden = !message;
  }

  function setRecentStatus(message, showRetry) {
    const status = document.getElementById("recent-publications-status");
    const retry = document.getElementById("recent-publications-retry");
    if (status) {
      status.textContent = message || "";
      status.hidden = !message;
    }
    if (retry) {
      retry.hidden = !showRetry;
    }
  }

  function isSafeUrl(url) {
    if (typeof url !== "string") return false;
    const trimmed = url.trim();
    if (!trimmed) return false;
    if (/^(javascript|data|vbscript):/i.test(trimmed)) return false;
    return true;
  }

  function appendSanitizedInlineNodes(target, sourceNode) {
    sourceNode.childNodes.forEach(function (child) {
      if (child.nodeType === Node.TEXT_NODE) {
        target.appendChild(document.createTextNode(child.textContent));
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        if (ALLOWED_INLINE_TAGS.has(child.tagName)) {
          const cleanEl = document.createElement(child.tagName.toLowerCase());
          appendSanitizedInlineNodes(cleanEl, child);
          target.appendChild(cleanEl);
        } else {
          appendSanitizedInlineNodes(target, child);
        }
      }
    });
  }

  function appendSanitizedInlineHtml(target, htmlString) {
    if (typeof htmlString !== "string") return;
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlString, "text/html");
    appendSanitizedInlineNodes(target, doc.body);
  }

  function decodeArchivePayload(encodedText) {
    const compact = encodedText.replace(/\s+/g, "");
    const reversed = compact.split("").reverse().join("");
    const binary = window.atob(reversed);
    const blob = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      blob[i] = binary.charCodeAt(i);
    }
    if (blob.length < 16) {
      throw new Error("Publication payload is truncated.");
    }

    const salt = blob.subarray(0, 16);
    const cipher = blob.subarray(16);
    const pepper = new Uint8Array(ARCHIVE_PEPPER.length);
    for (let i = 0; i < ARCHIVE_PEPPER.length; i += 1) {
      pepper[i] = ARCHIVE_PEPPER.charCodeAt(i);
    }

    let state = (
      (((salt[0] << 24) | (salt[1] << 16) | (salt[2] << 8) | salt[3]) ^ 0x9e3779b9) >>> 0
    );
    const plain = new Uint8Array(cipher.length);
    for (let i = 0; i < cipher.length; i += 1) {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      const mask = ((state >>> 16) ^ salt[i % salt.length] ^ pepper[i % pepper.length]) & 0xff;
      plain[i] = cipher[i] ^ mask;
    }

    const decoder = new TextDecoder("utf-8");
    const data = JSON.parse(decoder.decode(plain));
    if (!data || !Array.isArray(data.items)) {
      throw new Error("Publication payload has unexpected structure.");
    }
    return data;
  }

  function renderPublicationItem(pub) {
    const li = document.createElement("li");
    if (typeof pub.id === "string" && pub.id) {
      li.id = pub.id;
    }
    if (Array.isArray(pub.types)) {
      li.setAttribute("data-publication-types", pub.types.join(","));
    }

    const title = document.createElement("span");
    title.className = "pub-title";
    title.textContent = pub.title || "";
    li.appendChild(title);

    const authors = document.createElement("span");
    authors.className = "pub-authors";
    appendSanitizedInlineHtml(authors, pub.authors_html || "");
    li.appendChild(authors);

    const venue = document.createElement("span");
    venue.className = "pub-venue";
    appendSanitizedInlineHtml(venue, pub.venue_html || "");
    li.appendChild(venue);

    const actions = document.createElement("div");
    actions.className = "publication-actions";
    actions.setAttribute("aria-label", "Publication links and classifications");

    if (Array.isArray(pub.links)) {
      pub.links.forEach(function (link) {
        if (!link) return;
        const label = String(link.label || "");
        if (link.missing || !isSafeUrl(link.url)) {
          const missing = document.createElement("span");
          missing.className = "color-button color-button-missing";
          missing.title = label + " link unavailable";
          missing.setAttribute("aria-label", label + " link unavailable");
          missing.textContent = label;
          actions.appendChild(missing);
        } else {
          const anchor = document.createElement("a");
          anchor.className = "publication-action";
          anchor.href = link.url;
          anchor.target = "_blank";
          anchor.rel = "noopener noreferrer";
          const btn = document.createElement("span");
          btn.className = "color-button";
          btn.textContent = label;
          anchor.appendChild(btn);
          actions.appendChild(anchor);
        }
      });
    }

    if (Array.isArray(pub.type_labels)) {
      pub.type_labels.forEach(function (typeLabel) {
        const badge = document.createElement("span");
        badge.className = "color-button-type";
        badge.textContent = String(typeLabel);
        actions.appendChild(badge);
      });
    }

    if (Array.isArray(pub.tags)) {
      pub.tags.forEach(function (tag) {
        const badge = document.createElement("span");
        badge.className = "color-button-tag";
        badge.textContent = String(tag);
        actions.appendChild(badge);
      });
    }

    li.appendChild(actions);
    return li;
  }

  function scrollToHashTarget() {
    if (!window.location.hash || window.location.hash.length < 2) return;
    let targetId = "";
    try {
      targetId = decodeURIComponent(window.location.hash.slice(1));
    } catch (err) {
      return;
    }
    const container = document.getElementById("publications-container");
    const target = targetId && document.getElementById(targetId);
    if (!container || !target || !container.contains(target)) return;

    document.querySelectorAll(".pub-hash-target").forEach(function (el) {
      el.classList.remove("pub-hash-target");
    });
    target.classList.add("pub-hash-target");

    const reduceMotion = window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    target.scrollIntoView({ behavior: reduceMotion ? "auto" : "smooth", block: "center" });

    window.setTimeout(function () {
      target.classList.remove("pub-hash-target");
    }, 3500);
  }

  function loadRecentPublications() {
    const container = document.getElementById("publications-container");
    const mount = document.getElementById("recent-publications-mount");
    if (!container || !mount) return Promise.resolve(false);

    if (recentLoaded) {
      filterPublications("type", currentTypeFilter);
      return Promise.resolve(true);
    }
    if (recentLoading && recentLoadPromise) {
      return recentLoadPromise;
    }

    const src = container.getAttribute("data-recent-src");
    if (!src) {
      setRecentStatus("Recent publications source is unavailable. Please visit DBLP or Google Scholar.", false);
      return Promise.resolve(false);
    }

    recentLoading = true;
    setRecentStatus("Loading recent publications...", false);

    recentLoadPromise = window.fetch(src, { credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) {
          throw new Error("HTTP " + response.status);
        }
        return response.text();
      })
      .then(function (encodedText) {
        const payload = decodeArchivePayload(encodedText);
        const groups = new Map();
        payload.items.forEach(function (pub) {
          const yearKey = String(pub.year);
          if (!groups.has(yearKey)) {
            groups.set(yearKey, []);
          }
          groups.get(yearKey).push(pub);
        });

        const sortedYears = Array.from(groups.keys()).sort(function (a, b) {
          return Number(b) - Number(a);
        });

        const fragment = document.createDocumentFragment();
        sortedYears.forEach(function (yearKey) {
          const heading = document.createElement("h2");
          heading.className = "year-section";
          heading.setAttribute("data-year", yearKey);
          heading.setAttribute("data-original-text", "Year " + yearKey);
          heading.textContent = "Year " + yearKey;
          fragment.appendChild(heading);

          const list = document.createElement("ul");
          groups.get(yearKey).forEach(function (pub) {
            list.appendChild(renderPublicationItem(pub));
          });
          fragment.appendChild(list);
        });

        mount.textContent = "";
        mount.appendChild(fragment);
        recentLoaded = true;
        recentLoading = false;
        filterPublications("type", currentTypeFilter);
        scrollToHashTarget();
        return true;
      })
      .catch(function () {
        recentLoading = false;
        recentLoadPromise = null;
        setRecentStatus("Unable to load recent publications. Please try DBLP or Google Scholar.", true);
        return false;
      });

    return recentLoadPromise;
  }

  function loadArchiveData() {
    const els = getArchiveElements();
    if (!els || !els.list) return Promise.resolve(false);

    if (archiveLoaded) {
      filterPublications("type", currentTypeFilter);
      return Promise.resolve(true);
    }
    if (archiveLoading && archiveLoadPromise) {
      return archiveLoadPromise;
    }

    const src = els.section.getAttribute("data-archive-src");
    if (!src) {
      setArchiveStatus("Archive source is unavailable. Please visit DBLP or Google Scholar.");
      return Promise.resolve(false);
    }

    archiveLoading = true;
    setArchiveStatus("Loading earlier publications...");

    archiveLoadPromise = window.fetch(src, { credentials: "same-origin" })
      .then(function (response) {
        if (!response.ok) {
          throw new Error("HTTP " + response.status);
        }
        return response.text();
      })
      .then(function (encodedText) {
        const payload = decodeArchivePayload(encodedText);
        const fragment = document.createDocumentFragment();
        payload.items.forEach(function (pub) {
          fragment.appendChild(renderPublicationItem(pub));
        });
        els.list.textContent = "";
        els.list.appendChild(fragment);
        archiveLoaded = true;
        archiveLoading = false;
        setArchiveStatus("");
        filterPublications("type", currentTypeFilter);
        return true;
      })
      .catch(function () {
        archiveLoading = false;
        archiveLoadPromise = null;
        setArchiveStatus("Unable to load earlier publications. Please try DBLP or Google Scholar.");
        return false;
      });

    return archiveLoadPromise;
  }

  function loadAndExpandArchive() {
    setArchiveRevealed(true);
    setArchiveExpanded(true);
    return loadArchiveData();
  }

  function getActiveTypeLabel(typeButtons) {
    if (currentTypeFilter === "all") return "";
    const activeType = typeButtons.find(function (button) {
      return button.getAttribute("data-filter-type") === currentTypeFilter;
    });
    if (!activeType) return "";
    return activeType.textContent.replace(/\s*\(.*$/, "").trim();
  }

  function filterPublications(filterCategory, value) {
    if (filterCategory === "type") {
      currentTypeFilter = value;
    } else if (filterCategory === "year") {
      currentYearFilter = value;
    } else if (filterCategory === "search") {
      currentSearchFilter = value.trim().toLowerCase();
    }

    const typeButtons = Array.from(document.querySelectorAll("[data-filter-type]"));
    const yearButtons = Array.from(document.querySelectorAll("[data-filter-year]"));
    setActiveButton(typeButtons, currentTypeFilter, "data-filter-type");
    setActiveButton(yearButtons, currentYearFilter, "data-filter-year");

    const counts = { type: { all: 0 }, year: { all: 0 } };
    typeButtons.forEach(function (button) {
      counts.type[button.getAttribute("data-filter-type")] = 0;
    });
    yearButtons.forEach(function (button) {
      counts.year[button.getAttribute("data-filter-year")] = 0;
    });

    const activeTypeLabel = getActiveTypeLabel(typeButtons);
    let totalVisible = 0;

    document.querySelectorAll(".year-section").forEach(function (yearSection) {
      const year = yearSection.getAttribute("data-year");
      const pubList = yearSection.nextElementSibling;
      if (!pubList || pubList.tagName !== "UL") return;

      let visibleInYear = 0;
      pubList.querySelectorAll("li").forEach(function (publication) {
        const types = getPublicationTypes(publication);
        const matchesSearch = currentSearchFilter === "" ||
          publication.textContent.toLowerCase().includes(currentSearchFilter);
        const matchesType = currentTypeFilter === "all" || types.includes(currentTypeFilter);
        const matchesYear = currentYearFilter === "all" || year === currentYearFilter;

        if (matchesSearch && matchesYear) {
          counts.type.all += 1;
          types.forEach(function (type) {
            if (Object.prototype.hasOwnProperty.call(counts.type, type)) counts.type[type] += 1;
          });
        }
        if (matchesSearch && matchesType) {
          counts.year.all += 1;
          if (Object.prototype.hasOwnProperty.call(counts.year, year)) counts.year[year] += 1;
        }

        const visible = matchesSearch && matchesType && matchesYear;
        publication.style.display = visible ? "" : "none";
        if (visible) {
          visibleInYear += 1;
          totalVisible += 1;
        }
      });

      const hasVisiblePublications = visibleInYear > 0;
      yearSection.style.display = hasVisiblePublications ? "" : "none";
      pubList.style.display = hasVisiblePublications ? "" : "none";

      const originalText = yearSection.getAttribute("data-original-text") || yearSection.textContent.trim();
      yearSection.setAttribute("data-original-text", originalText);
      yearSection.textContent = activeTypeLabel ? originalText + " (" + activeTypeLabel + ")" : originalText;
    });

    const archiveEls = getArchiveElements();
    if (archiveEls && archiveEls.list) {
      if (archiveRevealed && archiveLoaded) {
        let visibleInArchive = 0;
        archiveEls.list.querySelectorAll("li").forEach(function (publication) {
          const types = getPublicationTypes(publication);
          const matchesSearch = currentSearchFilter === "" ||
            publication.textContent.toLowerCase().includes(currentSearchFilter);
          const matchesType = currentTypeFilter === "all" || types.includes(currentTypeFilter);
          const matchesYear = currentYearFilter === "all" || currentYearFilter === ARCHIVE_YEAR_KEY;

          if (matchesSearch && matchesYear) {
            counts.type.all += 1;
            types.forEach(function (type) {
              if (Object.prototype.hasOwnProperty.call(counts.type, type)) counts.type[type] += 1;
            });
          }
          if (matchesSearch && matchesType) {
            counts.year.all += 1;
            if (Object.prototype.hasOwnProperty.call(counts.year, ARCHIVE_YEAR_KEY)) {
              counts.year[ARCHIVE_YEAR_KEY] += 1;
            }
          }

          const visible = matchesSearch && matchesType && matchesYear;
          publication.style.display = visible ? "" : "none";
          if (visible) {
            visibleInArchive += 1;
            totalVisible += 1;
          }
        });

        const showArchiveSection = visibleInArchive > 0 || currentYearFilter === ARCHIVE_YEAR_KEY;
        archiveEls.section.hidden = !showArchiveSection;
        archiveEls.section.style.display = showArchiveSection ? "" : "none";
        if (currentYearFilter === ARCHIVE_YEAR_KEY && visibleInArchive === 0) {
          setArchiveStatus("No earlier publications match the current filter.");
        } else if (!archiveLoading) {
          setArchiveStatus("");
        }
      } else if (archiveRevealed) {
        const showArchiveSection = currentYearFilter === "all" || currentYearFilter === ARCHIVE_YEAR_KEY;
        archiveEls.section.hidden = !showArchiveSection;
        archiveEls.section.style.display = showArchiveSection ? "" : "none";
      } else {
        archiveEls.section.hidden = true;
        archiveEls.section.style.display = "none";
      }

      if (archiveEls.titleText) {
        const originalTitle = archiveEls.titleText.getAttribute("data-original-text") || archiveEls.titleText.textContent.trim();
        archiveEls.titleText.setAttribute("data-original-text", originalTitle);
        archiveEls.titleText.textContent = activeTypeLabel
          ? originalTitle + " (" + activeTypeLabel + ")"
          : originalTitle;
      }
    }

    typeButtons.forEach(function (button) {
      const key = button.getAttribute("data-filter-type");
      const count = document.getElementById("count-type-" + key);
      if (count) count.textContent = recentLoaded ? "(" + (counts.type[key] || 0) + ")" : "";
    });
    yearButtons.forEach(function (button) {
      const key = button.getAttribute("data-filter-year");
      const count = document.getElementById("count-year-" + key);
      if (!count) return;
      if (key === ARCHIVE_YEAR_KEY && (!archiveRevealed || !archiveLoaded)) {
        count.textContent = "";
      } else if (!recentLoaded) {
        count.textContent = "";
      } else {
        count.textContent = "(" + (counts.year[key] || 0) + ")";
      }
    });

    const resultCount = document.getElementById("search-results-count");
    if (resultCount) {
      resultCount.hidden = currentSearchFilter === "" || !recentLoaded;
      if (currentSearchFilter !== "" && recentLoaded) {
        resultCount.textContent = "Found " + totalVisible + " publication" + (totalVisible === 1 ? "" : "s");
      }
    }
  }

  function setupArchiveRevealToggle() {
    const els = getArchiveElements();
    if (!els || !els.revealBtn) return;

    els.revealBtn.addEventListener("click", function (event) {
      if (!event.isTrusted) return;
      if (archiveRevealed) {
        setArchiveRevealed(false);
        filterPublications("year", currentYearFilter);
      } else {
        setArchiveRevealed(true);
        setArchiveExpanded(false);
        filterPublications("type", currentTypeFilter);
        loadArchiveData();
      }
    });
  }

  function setupArchiveToggle() {
    const els = getArchiveElements();
    if (!els || !els.toggle) return;

    els.toggle.addEventListener("click", function (event) {
      if (!event.isTrusted) return;
      if (isArchiveExpanded()) {
        setArchiveExpanded(false);
        if (currentYearFilter === ARCHIVE_YEAR_KEY) {
          filterPublications("year", "all");
        }
      } else {
        loadAndExpandArchive();
      }
    });
  }

  function setupRecentRetryButton() {
    const retry = document.getElementById("recent-publications-retry");
    if (!retry) return;

    retry.addEventListener("click", function (event) {
      if (!event.isTrusted) return;
      loadRecentPublications();
    });
  }

  function setupAcknowledgements() {
    const container = document.getElementById("acknowledgements-collapsible");
    const toggle = container && container.querySelector(".acknowledgements-toggle");
    const content = document.getElementById("acknowledgements-content");
    if (!container || !toggle || !content) return;

    toggle.addEventListener("click", function () {
      const expanded = toggle.getAttribute("aria-expanded") === "true";
      toggle.setAttribute("aria-expanded", expanded ? "false" : "true");
      content.hidden = expanded;
      container.classList.toggle("acknowledgements-collapsed", expanded);
    });
  }

  document.addEventListener("DOMContentLoaded", function () {
    const typeButtons = document.querySelectorAll("[data-filter-type]");
    const yearButtons = document.querySelectorAll("[data-filter-year]");
    const search = document.getElementById("publication-search");

    typeButtons.forEach(function (button) {
      button.addEventListener("click", function () {
        filterPublications("type", button.getAttribute("data-filter-type"));
      });
    });
    yearButtons.forEach(function (button) {
      button.addEventListener("click", function (event) {
        const yearKey = button.getAttribute("data-filter-year");
        if (yearKey === ARCHIVE_YEAR_KEY) {
          if (!event.isTrusted) return;
          if (currentYearFilter === ARCHIVE_YEAR_KEY && isArchiveExpanded()) {
            setArchiveExpanded(false);
            filterPublications("year", "all");
            return;
          }
          filterPublications("year", yearKey);
          loadAndExpandArchive();
          return;
        }
        filterPublications("year", yearKey);
      });
    });
    if (search) {
      search.addEventListener("input", function () {
        filterPublications("search", search.value);
      });
    }

    setupRecentRetryButton();
    setupArchiveRevealToggle();
    setupArchiveToggle();
    setupAcknowledgements();
    filterPublications("type", "all");

    window.addEventListener("hashchange", scrollToHashTarget);

    if (navigator.webdriver === true) {
      setRecentStatus(
        "Automated browser detected. Click below to load recent publications, or visit DBLP / Google Scholar.",
        true
      );
    } else {
      loadRecentPublications();
    }
  });

  // Keep a small public API for bookmarks or older cached markup.
  window.filterPublications = filterPublications;
})();
