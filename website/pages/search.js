// T-2007: the site search. The header of every page has a search box (hidden until this script runs, so a page
// without JS shows nothing broken). From 2 typed characters it loads search-index.json (written by website/build.ts)
// once, and lists the sections that hold every typed word: a title hit ranks over a heading hit over a text hit,
// guide pages over blog posts over research notes on ties. Without a document (a test) it only sets symccSearch.
(function (g) {
  var KIND_RANK = { Guide: 0, Blog: 1, Research: 2 }
  var LIMIT = 8
  var PER_PAGE = 3
  var MIN_CHARS = 2

  function words(query) {
    return String(query).toLowerCase().split(/\s+/).filter(Boolean)
  }

  // the page's file name counts as part of its title ("org-mem" finds org-mem.html)
  function titleText(page) {
    var file = page.url.replace(/^.*\//, '').replace(/\.html$/, '')
    return (page.title + ' ' + file).toLowerCase()
  }

  // The best sections for `query`, best first: [{ page, section, score }]
  function match(index, query, limit) {
    var ws = words(query)
    if (!ws.length || String(query).trim().length < MIN_CHARS) return []
    var hits = []
    index.forEach(function (page, pi) {
      var title = titleText(page)
      page.sections.forEach(function (s, si) {
        var head = s.heading.toLowerCase()
        var text = s.text.toLowerCase()
        var score = 0
        for (var i = 0; i < ws.length; i++) {
          var w = ws[i]
          if (title.indexOf(w) >= 0) score += 100
          else if (head.indexOf(w) >= 0) score += 10
          else if (text.indexOf(w) >= 0) score += 1
          else return
        }
        hits.push({ page: page, section: s, score: score, kind: KIND_RANK[page.kind] == null ? 3 : KIND_RANK[page.kind], pi: pi, si: si })
      })
    })
    hits.sort(function (a, b) { return b.score - a.score || a.kind - b.kind || a.pi - b.pi || a.si - b.si })
    var per = {}
    var out = []
    for (var k = 0; k < hits.length && out.length < (limit || LIMIT); k++) {
      var h = hits[k]
      per[h.pi] = (per[h.pi] || 0) + 1
      if (per[h.pi] <= PER_PAGE) out.push({ page: h.page, section: h.section, score: h.score })
    }
    return out
  }

  function escapeHtml(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
  }

  // `text` escaped, with each of `ws` marked
  function highlight(text, ws) {
    var html = escapeHtml(text)
    var parts = ws.map(function (w) { return escapeHtml(w).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') }).filter(Boolean)
    if (!parts.length) return html
    // don't match inside an entity such as &amp;
    return html.replace(new RegExp('(&[a-z]+;)|(' + parts.join('|') + ')', 'gi'), function (all, ent, hit) { return ent || '<mark>' + hit + '</mark>' })
  }

  // a short piece of the text around the first typed word
  function snippet(text, ws, size) {
    size = size || 160
    var low = text.toLowerCase()
    var at = -1
    ws.forEach(function (w) { var k = low.indexOf(w); if (k >= 0 && (at < 0 || k < at)) at = k })
    var start = Math.max(0, at - 50)
    if (start > 0) { var sp = text.indexOf(' ', start); if (sp >= 0 && sp < at) start = sp + 1 }
    var piece = text.slice(start, start + size)
    if (start + size < text.length) { var last = piece.lastIndexOf(' '); if (last > size / 2) piece = piece.slice(0, last) }
    return (start > 0 ? '…' : '') + piece + (start + piece.length < text.length ? '…' : '')
  }

  g.symccSearch = { match: match, words: words, snippet: snippet, highlight: highlight }
  if (typeof document === 'undefined') return

  var script = document.currentScript
  var base = new URL('.', script && script.src ? script.src : location.href)
  var box = document.querySelector('.site-search')
  if (!box) return
  var input = box.querySelector('.search-input')
  var list = box.querySelector('.search-results')
  var opener = box.querySelector('.search-open')
  if (!input || !list) return
  box.hidden = false

  var loading = null
  var index = null
  var active = -1
  var shown = []

  function load() {
    if (!loading) {
      loading = fetch(new URL('search-index.json', base).href)
        .then(function (r) { if (!r.ok) throw new Error(String(r.status)); return r.json() })
        .then(function (data) { index = data.pages || []; return index })
        .catch(function (e) { loading = null; throw e }) // a failed load is tried again on the next key
    }
    return loading
  }

  function setActive(k) {
    var items = list.querySelectorAll('.search-hit')
    if (!items.length) { active = -1; input.removeAttribute('aria-activedescendant'); return }
    active = (k + items.length) % items.length
    for (var i = 0; i < items.length; i++) items[i].setAttribute('aria-selected', i === active ? 'true' : 'false')
    input.setAttribute('aria-activedescendant', items[active].id)
    items[active].scrollIntoView({ block: 'nearest' })
  }

  function showList(html) {
    list.innerHTML = html
    list.hidden = false
    input.setAttribute('aria-expanded', 'true')
  }

  function close() {
    list.hidden = true
    list.innerHTML = ''
    shown = []
    active = -1
    input.setAttribute('aria-expanded', 'false')
    input.removeAttribute('aria-activedescendant')
  }

  function fold() {
    close()
    box.classList.remove('open')
    if (opener) opener.setAttribute('aria-expanded', 'false')
  }

  function render() {
    var q = input.value.trim()
    if (q.length < 2) { close(); return }
    if (!index) {
      load().then(render, function () { if (input.value.trim() === q) showList('<p class="search-none">Search is not available right now.</p>') })
      return
    }
    var ws = words(q)
    shown = match(index, q)
    if (!shown.length) { showList('<p class="search-none">No results for “' + escapeHtml(q) + '”.</p>'); active = -1; return }
    showList(shown.map(function (h, i) {
      var href = new URL(h.page.url + (h.section.id ? '#' + h.section.id : ''), base).href
      var head = h.section.heading && h.section.heading !== h.page.title ? '<span class="sr-head">' + highlight(h.section.heading, ws) + '</span>' : ''
      return '<a class="search-hit" role="option" aria-selected="false" id="search-hit-' + i + '" href="' + escapeHtml(href) + '">' +
        '<span class="sr-top"><span class="sr-title">' + highlight(h.page.title, ws) + '</span><span class="sr-kind">' + escapeHtml(h.page.kind) + '</span></span>' +
        head + '<span class="sr-snip">' + highlight(snippet(h.section.text, ws), ws) + '</span></a>'
    }).join(''))
    setActive(0)
  }

  input.addEventListener('input', render)
  input.addEventListener('focus', function () { if (input.value.trim().length >= 2) render() })
  input.addEventListener('keydown', function (e) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (list.hidden) { render(); return }
      e.preventDefault()
      setActive(active + (e.key === 'ArrowDown' ? 1 : -1))
    } else if (e.key === 'Enter') {
      var items = list.querySelectorAll('.search-hit')
      var a = items[active >= 0 ? active : 0]
      if (a) { e.preventDefault(); fold(); location.href = a.href }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      if (!list.hidden) close()
      else { fold(); input.blur(); if (opener && getComputedStyle(opener).display !== 'none') opener.focus() }
    }
  })
  list.addEventListener('click', function (e) {
    var a = e.target.closest && e.target.closest('.search-hit')
    if (a) setTimeout(fold, 0) // after the link is followed (a link to this page only scrolls)
  })
  if (opener) {
    opener.addEventListener('click', function () {
      var open = !box.classList.contains('open')
      if (!open) { fold(); return }
      box.classList.add('open')
      opener.setAttribute('aria-expanded', 'true')
      input.focus()
    })
  }
  document.addEventListener('mousedown', function (e) { if (!box.contains(e.target)) fold() })
  document.addEventListener('focusin', function (e) { if (!box.contains(e.target)) fold() })
})(typeof globalThis !== 'undefined' ? globalThis : this)
