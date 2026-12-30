// SPDX-License-Identifier: MIT
// Session identity includes the host URL and creation time. A reused tmux ID must
// never inherit an old split, draft, or closed state.
function createWorkspace() {
	const storageKey = 'deck-workspaces-v3'
	function validId(id) {
		if (typeof id !== 'string') return false
		try {
			const parts = JSON.parse(id)
			return Array.isArray(parts) && typeof parts[0] === 'string' && parts.length === 3
		} catch { return false }
	}
	const unique = ids => Array.isArray(ids) ? [...new Set(ids.filter(validId))] : []
	function normalize(space, name = 'Main') {
		const slots = unique(space?.slots).slice(0, 4)
		const active = validId(space?.active) ? space.active : slots[0] || unique(space?.tabs)[0] || null
		if (active && !slots.includes(active)) slots.splice(0, 1, active)
		const tabs = unique([...unique(space?.tabs), ...slots])
		const groups = {}
		for (const id of tabs) {
			const group = slots.includes(id) ? slots.indexOf(id) : space?.groups?.[id]
			if (Number.isInteger(group) && group > 0 && group < slots.length) groups[id] = group
		}
		return {
			id: typeof space?.id === 'string' ? space.id : crypto.randomUUID(),
			name: typeof space?.name === 'string' && space.name.trim() ? space.name.trim().slice(0, 48) : name,
			autoName: space?.autoName === true,
			tabs, groups, ratio: Number.isFinite(space?.ratio) ? Math.max(25, Math.min(75, space.ratio)) : 50,
			active, slots, layout: space?.layout === 'down' ? 'down' : 'right',
			recent: unique(space?.recent).slice(0, 40),
		}
	}
	let saved, legacy
	try {
		saved = JSON.parse(localStorage.getItem(storageKey) || localStorage.getItem('deck-workspaces-v2'))
		legacy = JSON.parse(localStorage.getItem('deck-workspace-v1'))
	} catch {}
	let spaces = Array.isArray(saved?.spaces) ? saved.spaces.map(space => normalize(space)) : []
	if (!spaces.length) spaces = [normalize(legacy || {autoName:true})]
	let current = spaces.find(space => space.id === saved?.selected) || spaces[0]
	// A terminal has one home. For previously shared tabs prefer the workspace
	// that was selected at upgrade, then the first one in sidebar order.
	const claimed = new Set()
	for (const space of [current, ...spaces.filter(item => item !== current)]) {
		for (const id of [...space.tabs]) {
			if (claimed.has(id)) removeTab(space, id)
			else claimed.add(id)
		}
	}
	let restore = !location.hash && current.active
	let pendingSplit
	let visible = []
	let failed = null
	const mounted = new Map()
	const parked = new Map()
	const sidebar = setupSidebar()
	const continuity = createWorkspaceSync({desktop: desktopDevice, onChange: render})
	continuity.save({selected:current.id, spaces}, {initial:true})
	if (legacy || saved) save()
	function projectName(project, except) {
		const base = project?.trim().slice(0, 42) || 'Workspace'
		const used = new Set(spaces.filter(s => s !== except).map(s => s.name.toLowerCase()))
		let name = base
		for (let n = 2; used.has(name.toLowerCase()); n++) name = base + ' ' + n
		return name
	}
	function setupSidebar() {
		const wide = desktopLayout
		const compact = matchMedia('(max-width: 959px)')
		function placeLauncher() {
			const list = $('list')
			list.classList.toggle('sheet-body', wide.matches)
			if (wide.matches) {
				$('empty').querySelector('.kbd-hints').before($('list-dock'))
				$('sheet-sessions').append(list)
			} else {
				$('sheet-sessions').classList.add('hidden')
				$('workspaces').after(list)
				list.append($('list-dock'))
			}
		}
		placeLauncher()
		wide.addEventListener('change', placeLauncher)
		new ResizeObserver(([entry]) => {
			$('groups').style.setProperty('--filters-height', entry.target.offsetHeight + 'px')
		}).observe($('list').querySelector('.sidebar-filters'))
		const handle = $('sidebar-resize')
		const min = 226, max = 440
		const toggle = $('sidebar-toggle')
		const filters = [$('sidebar-filter'), $('phone-filter')]
		function resize(width) {
			const size = Math.max(min, Math.min(max, Math.round(width)))
			app.style.setProperty('--sidebar-width', size + 'px')
			handle.setAttribute('aria-valuenow', size)
			settings.sidebarWidth = size
		}
		function show(visible, persist = true) {
			app.classList.toggle('sidebar-hidden', !visible)
			toggle.setAttribute('aria-expanded', visible)
			if (persist && !compact.matches) settings.sidebarHidden = !visible
		}
		handle.setAttribute('aria-valuemin', min)
		handle.setAttribute('aria-valuemax', max)
		resize(Number(settings.sidebarWidth) || 270)
		function autoHide() { show(!settings.sidebarHidden && !compact.matches, false) }
		autoHide()
		compact.addEventListener('change', autoHide)
		handle.onpointerdown = e => {
			if (e.button || !e.isPrimary) return
			e.preventDefault()
			handle.setPointerCapture(e.pointerId)
			app.classList.add('resizing')
		}
		handle.onpointermove = e => {
			if (handle.hasPointerCapture(e.pointerId)) resize(e.clientX)
		}
		handle.onlostpointercapture = () => {
			app.classList.remove('resizing')
			saveSettings()
		}
		handle.ondblclick = () => { resize(270); saveSettings() }
		handle.onkeydown = e => {
			if (!['ArrowRight', 'ArrowLeft', 'Home', 'End'].includes(e.key)) return
			e.preventDefault()
			resize(e.key === 'Home' ? min : e.key === 'End' ? max : settings.sidebarWidth + (e.key === 'ArrowRight' ? 12 : -12))
			saveSettings()
		}
		for (const item of document.querySelectorAll('.rail-item')) {
			item.title = item.textContent.trim()
			item.setAttribute('aria-label', item.title)
		}
		for (const button of filters) button.onclick = () => {
			const expanded = $('list').classList.toggle('filtering')
			for (const toggle of filters) toggle.setAttribute('aria-expanded', expanded)
		}
		return visible => { show(visible); saveSettings() }
	}
	function edit(open) {
		$('pane').classList.toggle('editing', open)
		$('draft-toggle').setAttribute('aria-expanded', open)
		if (open) {
			autoGrow($('text'))
			$('text').focus({ preventScroll: true })
		}
	}

	const closed = s => readingHistory.get(readingKey(s))?.closed || 0
	const find = id => allSessions().find(s => readingKey(s) === id)
	const available = s => s && NodeManager.get(s.nodeId)?.status === 'online'
	const history = sessions => sessions.filter(closed).sort((a,b) => closed(b) - closed(a))

	function save(publish = true) {
		if (publish) continuity.save({selected:current.id, spaces})
		try {
			localStorage.setItem(storageKey, JSON.stringify({ selected: current.id, spaces }))
			localStorage.removeItem('deck-workspace-v1')
			localStorage.removeItem('deck-workspaces-v2')
		} catch { toast('Workspace changes could not be saved on this device.') }
	}
	function nodeFor(id) {
		try { return NodeManager.get(parsePaneKey(JSON.parse(id)[0]).nodeId) } catch { return null }
	}
	// slots holds the visible tab in each split. groups maps background tabs
	// to their split index, defaulting to the first pane for old layouts.
	const owner = id => spaces.find(space => space.tabs.includes(id))
	function paneTabs(space, id) {
		const group = space.groups[id] || 0
		return space.tabs.filter(tab => (space.groups[tab] || 0) === group)
	}
	function removeTab(space, id) {
		if (!space.tabs.includes(id)) return
		const group = space.groups[id] || 0
		const tabs = paneTabs(space, id)
		const at = tabs.indexOf(id)
		const next = tabs[at + 1] || tabs[at - 1]
		space.tabs.splice(space.tabs.indexOf(id), 1)
		delete space.groups[id]
		if (space.slots[group] === id) {
			if (next) space.slots[group] = next
			else {
				space.slots.splice(group, 1)
				for (const tab of space.tabs) if (space.groups[tab] > group) space.groups[tab]--
			}
		}
		if (space.active === id) space.active = next || space.slots[0] || null
	}
	function addTab(space, id, anchor = space.active) {
		const group = space.groups[anchor] || 0
		if (group) space.groups[id] = group
		space.tabs.push(id)
		if (space.autoName && space.tabs.length === 1) {
			const project = find(id)?.project
			if (project) space.name = projectName(project, space)
		}
		if (!space.active) {
			space.active = id
			space.slots = [id]
		}
	}
	function activate(s) {
		if (!s) return
		const id = readingKey(s)
		const record = readingHistory.get(id)
		if (record?.closed) {
			delete record.closed
			saveHistory()
		}
		const home = owner(id)
		if (home && home !== current) {
			current = home
			window.history.replaceState({workspaceId: current.id}, '', location.href)
		} else if (current.active === id) return
		if (!home) addTab(current, id)
		for (const space of spaces) space.recent = space.recent.filter(item => item !== id)
		current.slots[current.groups[id] || 0] = id
		current.active = id
		save()
	}
	function selectSpace(space) {
		if (!space) return
		if (current !== space) {
			current = space
			save()
		}
		const next = find(current.active)
		if (available(next)) {
			if (innerWidth < 960) sidebar(false)
			go('pane', next.key)
		} else {
			go('list')
			restore = current.active
		}
	}
	function close(s) {
		if (!s || closed(s)) return
		const id = readingKey(s)
		const home = owner(id) || current
		home.recent = [id, ...home.recent.filter(item => item !== id)].slice(0, 40)
		removeTab(home, id)
		readingHistory.set(id, { ...readingHistory.get(id), closed: Date.now() })
		saveHistory()
		save()
		if (s.key === S.pane) selectSpace(current)
		else { render(); focus() }
		toast('Closed to History · Process still running')
	}

	// A remote host can report later than the primary. Never discard its tabs
	// just because authentication or the initial state request is pending.
	function update(sessions) {
		continuity.refresh()
		const index = new Map(sessions.map(s => [readingKey(s), s]))
		for (const [id, item] of parked) {
			if (!reusable(id, item, index.get(id))) dispose(id)
		}
		let changed = false
		const previous = current.active
		for (const space of spaces) {
			for (const id of [...space.tabs]) {
				if (index.has(id)) continue
				const node = nodeFor(id)
				if (node?.status !== 'online' || !node.state?.sessions) continue
				removeTab(space, id)
				changed = true
			}
		}
		if (changed) save()
		if (previous !== current.active) {
			if (restore) restore = current.active
			if (previous && S.view === 'pane' && JSON.parse(previous)[0] === S.pane) {
				selectSpace(current)
				return true
			}
		}
		if (S.view === 'pane') activate(sessions.find(s => s.key === S.pane))
		if (restore && S.view === 'list' && !location.hash && !topOpenSheet()) {
			const s = index.get(restore)
			if (available(s) && !closed(s)) {
				restore = null
				location.replace('#p=' + encodeURIComponent(s.key))
			}
		}
		renderSpaces(index)
		return false
	}
	let editingSpace = null
	function showSpaceForm(space = null) {
		editingSpace = space
		const input = $('workspace-name')
		input.value = space?.name || ''
		input.setCustomValidity('')
		$('workspace-title').textContent = space ? 'Edit workspace' : 'New workspace'
		$('workspace-submit').textContent = space ? 'Save' : 'Create'
		$('workspace-description').textContent = space ? 'Removing this workspace keeps its sessions running. Reopen them with Find session.' :
			'Open sessions from any machine as tabs. Names and tabs sync to your phone. Splits stay on this device.'
		$('workspace-remove').classList.toggle('hidden', !space || spaces.length === 1)
		$('sheet-workspace').classList.remove('hidden')
		input.focus()
		input.select()
	}
	$('workspace-name').oninput = e => e.target.setCustomValidity('')
	$('workspace-form').onsubmit = e => {
		e.preventDefault()
		const input = $('workspace-name')
		const name = input.value.trim()
		if (!name || spaces.some(space => space !== editingSpace && space.name.toLowerCase() === name.toLowerCase())) {
			input.setCustomValidity(name ? 'That workspace already exists.' : 'Choose a name.')
			input.reportValidity()
			return
		}
		closeSheet($('sheet-workspace'))
		if (editingSpace) {
			editingSpace.name = name
			editingSpace.autoName = false
			save()
			render()
			return
		}
		const space = normalize(null, name)
		spaces.push(space)
		selectSpace(space)
		$('workspace-list').scrollTop = $('workspace-list').scrollHeight
	}
	$('workspace-remove').onclick = async () => {
		const space = editingSpace
		if (!space || spaces.length < 2) return
		closeSheet($('sheet-workspace'))
		const answer = openConfirm({ title: 'Remove ' + space.name + '?', message: 'This removes the tab layout on this device. All sessions will keep running.', okLabel: 'Remove', danger: true })
		$('confirm-cancel').focus()
		if (!await answer) return focus()
		spaces = spaces.filter(item => item !== space)
		if (current === space) selectSpace(spaces[0])
		else { save(); render(); focus() }
	}
	$('workspace-list').onclick = e => {
		const row = e.target.closest('[data-space]')
		if (!row) return
		const space = spaces.find(item => item.id === row.dataset.space)
		if (e.target.closest('[data-edit-space]')) showSpaceForm(space)
		else selectSpace(space)
	}
	const tabbar = $('workspace-tabs')
	const pane = $('pane')
	function renderSpaces(index) {
		setHtml('space-list', $('workspace-list'), spaces.map((space, i) => {
			const name = esc(space.name)
			const sessions = space.tabs.map(id => index.get(id)).filter(Boolean)
			const needs = sessions.filter(isNeeds).length
			const working = sessions.some(s => displayStatus(s) === 'working')
			const active = index.get(space.active)
			const count = space.tabs.length
			const machines = [...new Set(sessions.map(s => s.nodeName))]
			const subtitle = [count === 1 ? '1 tab' : count + ' tabs', machines.length > 1 ? machines.length + ' hosts' : machines[0], !space.autoName && active?.project].filter(Boolean).join(' · ')
			const branch = active?.branch
			return `<div class="space-item${needs ? ' waiting' : ''}" draggable="true" data-space="${esc(space.id)}">
				<button class="space-name" aria-pressed="${space === current}" title="${name} · ${esc(subtitle)}">
					<svg viewBox="0 0 24 24"><path d="m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5"/></svg>
					<span>${name}</span>${needs ? '<b title="Needs you" aria-label="' + needs + ' waiting">' + needs + '</b>' : ''}<small>${i < 9 ? '⌘' + (i+1) : ''}</small>
					<em>${working ? '<i class="working-dot"></i>' : ''}${esc(subtitle)}</em>
					${branch ? '<em class="space-branch" title="' + esc(branch) + '">' + ICON.branch + esc(branch) + '</em>' : ''}
				</button>
				<button data-edit-space aria-label="Edit ${name}" title="Edit workspace">•••</button>
			</div>`
		}).join(''))
		$('empty-workspace').textContent = current.name
		$('workspace-hint').textContent = current.active && !available(index.get(current.active)) ?
			'Waiting for ' + (nodeFor(current.active)?.label || 'this machine') + ' · Choose another session to continue.' :
			'Start a session or open an existing one as a tab.'
		const hasTabs = S.view === 'pane' && current.tabs.length > 0
		$('pane-head').classList.toggle('has-tabs', hasTabs)
		if (!hasTabs || !index.has(current.active)) {
			$('pane-head').classList.remove('split')
			if (hasTabs) renderTabs(tabbar, index, current.active, current.tabs)
			else tabbar.replaceChildren()
		}
	}
	function renderTabs(bar, index, selectedId, ids) {
		const html = ids.map(id => {
			const i = current.tabs.indexOf(id)
			const s = index.get(id)
			const name = esc(s ? displayTitle(s) : nodeFor(id)?.label || 'Unavailable')
			const status = s ? displayStatus(s) : 'offline'
			const selected = id === selectedId
			const detail = s ? [s.nodeName, s.project, s.branch, HARNESS_NAMES[s.harness]].filter(Boolean).join(' · ') : 'Waiting for connection'
			return `<div class="session-tab${status === 'needs-you' ? ' waiting' : ''}" draggable="true" data-tab-index="${i}">
				<button role="tab" aria-selected="${selected}" tabindex="${selected ? 0 : -1}" title="${name}&#10;${esc(detail)} · ${STATE_LABEL[status]}">
					<span class="state ${status}"><i></i></span>${selected && s && NodeManager.multi() ? '<small>' + esc(s.nodeName) + '</small>' : ''}<span>${name}</span>
				</button>
				<button class="tab-close" title="Close tab" aria-label="Close ${name} tab">×</button>
			</div>`
		}).join('') + (bar === tabbar ? '' : '<button class="pane-add" aria-label="New tab in this pane" title="New tab in this pane">+</button>')
		if (bar.tabHtml !== html || !bar.childElementCount) {
			bar.tabHtml = html
			bar.innerHTML = html
		}
		if (bar.selectedId !== selectedId) {
			bar.selectedId = selectedId
			bar.querySelector('[aria-selected=true]')?.scrollIntoView({inline:'nearest', block:'nearest'})
		}
	}
	function openTab(id) {
		if (!id) return
		const s = find(id)
		if (!available(s)) return toast('Reconnect this machine in Settings to open its tab.')
		go('pane', s.key)
	}
	function stepTab(step, active = current.active) {
		const index = new Map(allSessions().map(s => [readingKey(s), s]))
		const tabs = paneTabs(current, active).map(id => index.get(id)).filter(available)
		if (!tabs.length) return
		const at = tabs.findIndex(s => readingKey(s) === active)
		go('pane', tabs[((at < 0 && step < 0 ? 0 : at) + step + tabs.length) % tabs.length].key)
	}
	pane.onclick = e => {
		const add = e.target.closest('.pane-add')
		if (add) {
			openTab(add.closest('[role=tablist]').selectedId)
			return openNewSheet()
		}
		const row = e.target.closest('[data-tab-index]')
		if (!row) return
		const index = Number(row.dataset.tabIndex)
		const id = current.tabs[index]
		if (!e.target.closest('.tab-close')) return openTab(id)
		const s = find(id)
		if (s) close(s)
		else { removeTab(current, id); save(); render(); focus() }
	}
	pane.onkeydown = e => {
		const bar = e.target.closest('[role=tablist]')
		if (!bar || !['ArrowLeft','ArrowRight'].includes(e.key)) return
		e.preventDefault()
		stepTab(e.key === 'ArrowRight' ? 1 : -1, bar.selectedId)
		const next = pane.querySelector('.focused .terminal-title:not(:empty)') || tabbar
		next.querySelector('[aria-selected=true]')?.focus()
	}
	let dragging, movingSpace
	$('workspace-list').ondragstart = e => {
		movingSpace = spaces.find(item => item.id === e.target.closest('[data-space]')?.dataset.space)
		if (!movingSpace) return
		e.dataTransfer.setData('application/x-deck-workspace', movingSpace.id)
		e.dataTransfer.effectAllowed = 'move'
	}
	$('workspace-list').ondragend = endDrag
	pane.ondragstart = e => {
		const row = e.target.closest('[data-tab-index]')
		if (!row) return
		dragging = current.tabs[Number(row.dataset.tabIndex)]
		e.dataTransfer.setData('application/x-deck-tab', String(row.dataset.tabIndex))
		e.dataTransfer.effectAllowed = 'move'
	}
	pane.ondragover = e => {
		if (dragging && e.target.closest('[data-tab-index]')) e.preventDefault()
	}
	function endDrag() {
		dragging = movingSpace = null
		$('workspace-list').querySelector('.drop-target')?.classList.remove('drop-target')
	}
	pane.ondragend = endDrag
	$('workspace-list').ondragover = e => {
		const row = e.target.closest('[data-space]')
		if ((!dragging && !movingSpace) || !row || row.dataset.space === (movingSpace || current).id) return
		e.preventDefault()
		row.classList.add('drop-target')
	}
	$('workspace-list').ondragleave = e => {
		const row = e.target.closest('[data-space]')
		if (row && !row.contains(e.relatedTarget)) row.classList.remove('drop-target')
	}
	$('workspace-list').ondrop = e => {
		const id = dragging, moving = movingSpace
		const space = spaces.find(item => item.id === e.target.closest('[data-space]')?.dataset.space)
		endDrag()
		if (moving && space) {
			e.preventDefault()
			const to = spaces.indexOf(space)
			spaces.splice(spaces.indexOf(moving), 1)
			spaces.splice(to, 0, moving)
			save()
			render()
			return focus()
		}
		if (!space || space === current || !current.tabs.includes(id)) return
		e.preventDefault()
		addTab(space, id)
		space.recent = space.recent.filter(tab => tab !== id)
		const movingActive = id === current.active
		removeTab(current, id)
		save()
		if (movingActive) selectSpace(current)
		else { render(); focus() }
		toast('Moved tab to ' + space.name)
	}
	pane.ondrop = e => {
		const target = e.target.closest('[data-tab-index]')
		const from = current.tabs.indexOf(dragging)
		if (!target || from < 0) return
		e.preventDefault()
		const to = Number(target.dataset.tabIndex)
		const other = current.tabs[to]
		if ((current.groups[other] || 0) !== (current.groups[dragging] || 0)) {
			removeTab(current, dragging)
			current.groups[dragging] = current.groups[other] || 0
			current.slots[current.groups[dragging]] = dragging
			current.active = dragging
		} else current.tabs.splice(from, 1)
		current.tabs.splice(to, 0, dragging)
		const moved = find(dragging)
		endDrag()
		tabbar.selectedId = null
		save()
		if (available(moved) && current.active === readingKey(moved) && S.pane !== moved.key) go('pane', moved.key)
		else { render(); focus() }
	}
	let codexHistory = null
	function clearHistoryView() {
		codexHistory = null
		$('history-preview').replaceChildren()
		$('history-preview').classList.add('hidden')
		$('history-browser').classList.remove('hidden')
		$('history-rows').replaceChildren()
		delete S.html['history-list']
	}
	function historyMode(codex) {
		clearHistoryView()
		$('history-search').value = ''
		$('history-search').placeholder = codex ? 'Search Codex conversations…' : 'Search closed sessions…'
		for (const button of $('history-modes').children) {
			const active = (button.id === 'history-codex') === codex
			button.classList.toggle('on',active)
			button.setAttribute('aria-pressed', String(active))
		}
		if (codex) {
			const nodes = NodeManager.online().filter(n => n.state?.node?.hasCodexHistory)
			const view = codexHistory = {rows:[],pending:nodes.length, failed:[]}
			for (const node of nodes) {
				const url = node.url
				api('codex-history',undefined,node.id).then(({threads}) => {
					if (view !== codexHistory || !S.authed || node !== NodeManager.get(node.id) || node.url !== url) return
					for (const thread of threads) view.rows.push({...thread,node,url})
					view.rows.sort((a,b) => b.at-a.at)
				}).catch(()=>view.failed.push(NodeManager.displayName(node))).finally(()=>{
					view.pending--
					if (view === codexHistory) renderHistory(allSessions())
				})
			}
		}
		renderHistory(allSessions())
		if (isFinePointer()) $('history-search').focus()
	}
	$('history-codex').onclick = () => historyMode(true)
	$('history-closed').onclick = () => historyMode(false)
	function validThread(t) {
		return S.authed && NodeManager.get(t.node.id) === t.node && t.node.url === t.url && t.node.status === 'online'
	}
	function showCodexHistory(sessions, query) {
		const view = codexHistory
		const rows = []
		const live = new Set()
		for (const s of sessions) {
			if (s.harness !== 'codex' || !available(s)) continue
			if (s.threadId) live.add(s.nodeId+'-'+s.threadId)
			if ([displayTitle(s),s.project,s.nodeName,s.transport,s.threadId,s.lastPrompt].join(' ').toLowerCase().includes(query))
				rows.push(choice(s,'open',s.transport === 'cmux' ? 'Live · cmux' : 'Live'))
		}
		for (const [i, t] of view.rows.entries()) {
			if (!validThread(t) || live.has(t.node.id+'-'+t.id)) continue
			const title = t.title || 'Conversation ' + t.id.slice(-6)
			const meta = [NodeManager.displayName(t.node),t.project,t.source === 'cli' ? 'CLI' : 'Editor',new Date(t.at).toLocaleDateString()].join(' · ')
			if (!(title+' '+meta+' '+t.id).toLowerCase().includes(query)) continue
			rows.push('<button class="menu-item workspace-choice" data-preview="'+i+'"><span>'+esc(title)+'<small>'+esc(meta)+'</small></span><b>'+(t.open?'In use':'View')+'</b></button>')
		}
		const status = (view.pending ? '<p class="hint">Loading conversations…</p>' : '') +
			(view.failed.length ? '<p class="hint">Could not load '+esc(view.failed.join(', '))+'.</p>' : '')
		setHtml('history-list',$('history-rows'),rows.join('')+status || '<div class="empty">No matching conversations on connected machines.</div>')
	}
	$('history-rows').addEventListener('click', async e => {
		const button = e.target.closest('[data-preview]')
		const view = codexHistory
		if (!button || !view) return
		const t = view.rows[Number(button.dataset.preview)]
		if (!t || !validThread(t)) return
		view.preview = t
		const box = $('history-preview')
		$('history-browser').classList.add('hidden')
		box.classList.remove('hidden')
		box.innerHTML = '<div class="sheet-head-row"><button class="btn small" data-back>‹ Conversations</button>'+
			(t.resumable ? '<button class="btn primary small" data-resume>Resume in '+esc(NodeManager.displayName(t.node))+'</button>' : '')+
			'</div><p class="hint"></p><div class="history-text">Loading…</div>'
		box.querySelector('.hint').textContent = [NodeManager.displayName(t.node),t.project,t.open ? 'Already in use' :
			t.resumable ? 'Resume starts a terminal in the original folder' : 'Read only'].join(' · ')
		box.querySelector('[data-back]').onclick = () => {
			view.preview = null
			box.replaceChildren()
			box.classList.add('hidden')
			$('history-browser').classList.remove('hidden')
			button.focus()
		}
		const resume = box.querySelector('[data-resume]')
		if (resume) resume.onclick = async () => {
			if (!validThread(t)) return toast('Reconnect this machine first.')
			resume.disabled = true
			try {
				await startSession({harness:'codex',folder:t.folder,resume:true,resumeId:t.id},t.node.id)
				if (view === codexHistory) closeSheet($('sheet-history'))
			} catch (err) { toast(err.message) }
			finally { resume.disabled = false }
		}
		const target = box.querySelector('.history-text')
		try {
			const {items,partial} = await api('codex-history?id='+encodeURIComponent(t.id),undefined,t.node.id)
			if (view !== codexHistory || view.preview !== t || !validThread(t)) return
			target.innerHTML = (partial ? '<p class="hint">Showing the latest messages.</p>' : '') +
				(items.map(m => '<article><b>'+(m.kind === 'user'?'You':'Codex')+'</b><div>'+esc(m.text)+'</div></article>').join('') || 'No saved messages yet.')
		} catch (err) { target.textContent = err.message }
	})
	function renderHistory(sessions) {
		if ($('sheet-history').classList.contains('hidden')) return
		const query = $('history-search').value.trim().toLowerCase()
		if (codexHistory) return showCodexHistory(sessions,query)
		const list = history(sessions).filter(s => [displayTitle(s), label(s), s.project, s.nodeName].join(' ').toLowerCase().includes(query))
		const html = list.map(s => choice(s, 'open', 'Reopen')).join('')
		setHtml('history-list', $('history-rows'), html || '<div class="empty">No matching closed sessions on connected machines.</div>')
	}
	function choice(s, action, hint) {
		return '<button class="menu-item workspace-choice" data-' + action + '="' + esc(s.key) + '">' +
			'<span>' + esc(displayTitle(s)) + '<small>' + esc([s.nodeName, s.project, STATE_LABEL[displayStatus(s)]].filter(Boolean).join(' · ')) +
			'</small></span><b>' + hint + '</b></button>'
	}
	function showHistory() {
		$('sheet-history').classList.remove('hidden')
		historyMode(false)
	}
	async function launchShell(kind) {
		const space = current
		const anchor = space.active
		const splitting = kind === 'right' || kind === 'down'
		if (splitting && (!S.pane || !anchor)) return
		if (splitting && find(anchor)?.transport === 'cmux') return toast('Open a new shell tab with ⌘T before splitting.')
		if (splitting && space.slots.length >= 4) return toast('Up to four panes per layout.')
		const source = anchor && find(anchor)
		const node = anchor ? nodeFor(anchor) : NodeManager.get(launchNodeId())
		if (node?.status !== 'online') return toast('Reconnect this machine before opening a tab.')
		const state = node.state
		const folders = state?.folders || []
		const preferred = anchor ? [source?.folder, source?.cwd, state?.workRoot] : [S.launch.folder]
		const folder = [...preferred, state?.lastFolder, folders[0]].find(dir => folders.includes(dir))
		if (!folder || !state?.node?.hasShell) {
			if (kind === 'workspace') return showSpaceForm()
			return splitting ? split(kind) : openNewSheet()
		}

		const view = S.view
		const key = await newShell(node.id, folder, source)
		if (!S.authed || !spaces.includes(space) || node !== NodeManager.get(node.id)) return
		const foreground = current === space && space.active === anchor && S.view === view && !topOpenSheet()
		const session = byKey(key)
		if (!session) return toast('Shell started. Find it with ⌘K when the machine reconnects.')
		const id = readingKey(session)
		if (owner(id)) return
		if (kind === 'workspace') {
			const next = normalize({autoName:true, name:projectName(session.project), active:id})
			spaces.push(next)
			if (foreground) return selectSpace(next)
			save()
			return render()
		}
		if (foreground) {
			if (splitting && space.slots.length < 4) return openSplit(session, kind)
			return go('pane', key)
		}
		// A remote launch may finish after the user has switched workspaces.
		// Keep the new tab with its original pane without taking focus back.
		addTab(space, id, space.tabs.includes(anchor) ? anchor : space.active)
		save()
		render()
	}
	function split(direction) {
		if (!desktopDevice() || !S.pane) return
		if (current.slots.length >= 4) return toast('Up to four panes per layout.')
		pendingSplit = { direction, source: current.active, space: current }
		const choices = ordered(allSessions()).filter(s => s.transport !== 'cmux' && available(s) && !closed(s) && !current.slots.includes(readingKey(s)) && (!owner(readingKey(s)) || owner(readingKey(s)) === current))
		$('split-title').textContent = direction === 'right' ? 'Split right' : 'Split down'
		$('split-choices').innerHTML = choices.map(s => choice(s, 'split', 'Open')).join('') +
			'<button class="menu-item" data-split="new">＋ New shell in this project</button>'
		$('sheet-split').classList.remove('hidden')
		$('split-choices').querySelector('button').focus()
	}
	async function addSplit(key) {
		const request = pendingSplit
		closeSheet($('sheet-split'))
		const source = byKey(S.pane)
		if (!available(source) || request?.source !== readingKey(source)) return
		if (key === 'new') {
			const node = NodeManager.get(source.nodeId)
			const folder = source.folder || node.state.folders?.find(f => f === source.cwd)
			if (!folder) return toast('Choose a folder from New to open a shell here.')
			key = await newShell(node.id, folder, source)
		}
		const s = byKey(key)
		if (!available(s) || current !== request.space || current.active !== request.source || current.slots.includes(readingKey(s))) return
		openSplit(s, request.direction)
	}
	function openSplit(s, direction) {
		current.layout = direction
		const id = readingKey(s)
		if (!current.tabs.includes(id)) current.tabs.push(id)
		current.groups[id] = current.slots.length
		current.slots.push(id)
		if (paneMode() !== 'terminal') changeMode('terminal')
		go('pane', s.key)
	}
	function dispose(id) {
		const instance = mounted.get(id) || parked.get(id)
		if (!instance) return
		clearTimeout(instance.expiry)
		parked.delete(id)
		mounted.delete(id)
		instance.terminal?.dispose()
		instance.cell.remove()
	}
	// Keep recent terminals across workspace changes without leaving hidden
	// keyboard targets. Never reuse a socket after a host or login change.
	function reusable(id, item, session) {
		return owner(id) && available(session) && session.terminalId === item.terminalId &&
			item.node.token === item.token && NodeManager.get(item.node.id) === item.node
	}
	function park(id, item) {
		if (!item.ready || !owner(id)) return dispose(id)
		mounted.delete(id)
		item.cell.remove()
		item.expiry = setTimeout(() => dispose(id), 300_000)
		parked.set(id, item)
	}
	function trim() {
		while (parked.size > 8) dispose(parked.keys().next().value)
	}
	function suspend() {
		for (const [id, item] of mounted) park(id, item)
		trim()
	}
	function stop() {
		for (const id of mounted.keys()) dispose(id)
		for (const id of parked.keys()) dispose(id)
	}
	function focus() {
		if (S.view !== 'pane' || topOpenSheet() || !isFinePointer()) return
		const active = mounted.get(current.active)
		if (active) { edit(false); active.terminal?.focus() }
		else $('text').focus({ preventScroll: true })
	}
	function mount(s, id) {
		const warm = parked.get(id)
		if (warm) {
			parked.delete(id)
			clearTimeout(warm.expiry)
			mounted.set(id, warm)
			$('terminal-grid').append(warm.cell)
			warm.terminal.fit()
			return warm
		}
		const node = NodeManager.get(s.nodeId)
		const cell = document.createElement('div')
		cell.className = 'terminal-cell'
		const title = document.createElement('div')
		title.setAttribute('role', 'tablist')
		title.setAttribute('aria-label', 'Pane tabs')
		title.className = 'terminal-title'
		const host = document.createElement('div')
		host.className = 'terminal-host'
		cell.append(title, host)
		$('terminal-grid').append(cell)
		const item = { cell, title, node, token: node.token, terminalId: s.terminalId }
		mounted.set(id, item)
		const select = () => {
			if (mounted.get(id) !== item || topOpenSheet()) return
			if (S.pane !== s.key) go('pane', s.key)
			else if ($('pane').classList.contains('editing')) edit(false)
		}
		title.onclick = e => { if (e.target === title) { select(); item.terminal?.focus() } }
		item.terminal = window.DeckTerminal.mount(host, {
			node, session: s, onFocus: select,
			currentSession: () => find(id),
			onRead() { if (current.active === id) markLatestRead() },
			onAuth() {
				if (parked.get(id) === item) dispose(id)
				else if (mounted.get(id) === item) NodeManager.requireLogin(node)
			},
			onReady() {
				item.ready = true
				if (mounted.get(id) !== item || current.active !== id) return
				if (document.activeElement === document.body) focus()
				markLatestRead()
			},
			onUnavailable(reason) {
				if (parked.get(id) === item) return dispose(id)
				if (mounted.get(id) !== item) return
				if (current.active === id) {
					failed = id
					stop()
					renderPane()
					tick()
				} else {
					dispose(id)
					current.slots = [current.active]
					current.groups = {}
					save()
					renderPane()
				}
				toast(reason || 'Live terminal unavailable. Using snapshot mode.')
			},
		})
		return item
	}
	const grid = $('terminal-grid')
	const divider = $('split-resize')
	function adjustSplit(percent) {
		current.ratio = Math.max(25, Math.min(75, Math.round(percent)))
		grid.style.setProperty('--split', current.ratio + '%')
		divider.setAttribute('aria-valuenow', current.ratio)
	}
	divider.onpointerdown = e => {
		if (e.button || !e.isPrimary) return
		e.preventDefault()
		divider.setPointerCapture(e.pointerId)
	}
	divider.onpointermove = e => {
		if (!divider.hasPointerCapture(e.pointerId)) return
		const rect = grid.getBoundingClientRect()
		adjustSplit(100 * (current.layout === 'right' ? (e.clientX - rect.left) / rect.width : (e.clientY - rect.top) / rect.height))
	}
	divider.onlostpointercapture = () => { save(); focus() }
	divider.ondblclick = () => { adjustSplit(50); save(); focus() }
	divider.onkeydown = e => {
		const keys = current.layout === 'right' ? ['ArrowLeft','ArrowRight'] : ['ArrowUp','ArrowDown']
		if (!keys.includes(e.key)) return
		e.preventDefault()
		adjustSplit(current.ratio + (e.key === keys[0] ? -5 : 5))
		save()
	}
	function sync(s, mode, sessions) {
		const desktop = desktopDevice()
		const live = s.transport !== 'cmux' && mode === 'terminal' && desktop && window.DeckTerminal && available(s) && failed !== readingKey(s)
		$('layout-tools').classList.toggle('hidden', !live)
		$('term').classList.toggle('hidden', Boolean(live))
		grid.classList.toggle('hidden', !live)
		$('pane').classList.toggle('interactive', Boolean(live))
		$('term-wrap').classList.toggle('snapshot', desktop && mode === 'terminal' && !live)
		const indexById = new Map(sessions.map(t => [readingKey(t), t]))
		const panes = current.slots.map(id => indexById.get(id)).filter(t => t.transport !== 'cmux' && available(t) && !closed(t))
		const split = live && panes.length > 1
		$('pane-head').classList.toggle('split', Boolean(split))
		if (!split && isDesktop()) renderTabs(tabbar, indexById, current.active, current.tabs)
		else if (tabbar.childElementCount) tabbar.replaceChildren()
		if (!live) {
			edit(false)
			return desktop ? suspend() : stop()
		}
		$('terminal-chat').classList.toggle('hidden', !hasChat(s))
		const ids = panes.map(readingKey)
		for (const [id, item] of [...parked, ...mounted]) {
			const session = indexById.get(id)
			if (!reusable(id, item, session)) dispose(id)
			else if (mounted.has(id) && !ids.includes(id)) park(id, item)
		}
		grid.dataset.layout = current.layout
		grid.dataset.count = panes.length
		if (panes.length === 2) {
			divider.setAttribute('aria-orientation', current.layout === 'right' ? 'vertical' : 'horizontal')
			adjustSplit(current.ratio)
		}
		$('unsplit').classList.toggle('hidden', current.slots.length < 2)
		for (const [index, session] of panes.entries()) {
			const id = ids[index]
			const item = mounted.get(id) || mount(session, id)
			item.cell.style.order = index
			item.cell.classList.toggle('focused', id === current.active)
			if (panes.length > 1) renderTabs(item.title, indexById, id, paneTabs(current, id))
			else if (item.title.childElementCount) item.title.replaceChildren()
		}
		trim()
	}
	function command(action) {
		if (!S.authed) return
		if (action.startsWith('voice-')) return window.deckVoice?.(action.slice(6))
		const sheet = topOpenSheet()
		if (action === 'insert-newline') {
			const field = document.activeElement
			if (field.matches('textarea:not(.xterm-helper-textarea)') && (!sheet || sheet.contains(field))) return insertDraftLine(field)
			if (sheet) return submitSheetShortcut(sheet)
			mounted.get(current.active)?.terminal?.command?.('newline')
			return
		}
		if (sheet) {
			if (action === 'close' || action === 'history' && sheet.id === 'sheet-inbox') closeSheet(sheet)
			if (action !== 'history' || sheet.id !== 'sheet-inbox') return
		}
		if (action.startsWith('terminal-')) return mounted.get(current.active)?.terminal?.command?.(action.slice(9))
		// Older Mac builds send session-N for Command-number.
		if (/^(session|workspace)-[1-9]$/.test(action)) {
			const i = Number(action.at(-1)) - 1
			selectSpace(spaces[i])
			$('workspace-list').children[i]?.scrollIntoView({block: 'nearest'})
			return
		}
		if (/^tab-[1-9]$/.test(action)) return openTab(paneTabs(current, current.active)[Number(action.at(-1)) - 1])
		switch (action) {
			case 'settings': return go('settings')
			case 'toggle-sidebar':
				if (isDesktop() && S.view === 'pane') {
					sidebar(app.classList.contains('sidebar-hidden'))
					focus()
				}
				return
			case 'draft':
				if (!mounted.has(current.active)) return
				if ($('pane').classList.contains('editing')) return focus()
				edit(true)
				return
			case 'previous-workspace':
			case 'next-workspace': {
				const step = action === 'next-workspace' ? 1 : -1
				const index = (spaces.indexOf(current) + step + spaces.length) % spaces.length
				selectSpace(spaces[index])
				$('workspace-list').children[index]?.scrollIntoView({block: 'nearest'})
				return
			}
			case 'rename-workspace': return showSpaceForm(current)
			case 'named-workspace': return showSpaceForm()
			case 'new-workspace': return launchShell('workspace').catch(error => toast(error.message))
			case 'new': return launchShell('tab').catch(error => toast(error.message))
			case 'history': return showHistory()
			case 'close': return close(byKey(S.pane))
			case 'reopen': {
				const s = current.recent.map(find).find(s => available(s) && closed(s))
				return s ? go('pane', s.key) : toast('No closed sessions available.')
			}
			case 'search':
				if (isDesktop()) {
					$('sheet-sessions').classList.remove('hidden')
					render()
				}
				if (!isDesktop() && S.view !== 'list') go('list')
				$('search').focus()
				$('search').select()
				return
			case 'previous': return stepTab(-1)
			case 'next': return stepTab(1)
			case 'toggle-mode':
				if (S.pane && !hasChat(byKey(S.pane))) return toast('Chat requires an agent transcript.')
				if (S.pane) changeMode(paneMode() === 'chat' ? 'terminal' : 'chat')
				return
			case 'choose-right': return split('right')
			case 'choose-down': return split('down')
			case 'split-right': return launchShell('right').catch(error => toast(error.message))
			case 'split-down': return launchShell('down').catch(error => toast(error.message))
			case 'unsplit':
				if (current.active) { current.slots = [current.active]; current.groups = {}; save(); render(); focus() }
				return
			case 'focus-next-pane': {
				const keys = current.slots.filter(id => mounted.has(id))
				const s = find(keys[(keys.indexOf(current.active) + 1) % keys.length])
				if (s) go('pane', s.key)
				return
			}
		}
	}
	$('history-search').addEventListener('input', () => renderHistory(allSessions()))
	window.addEventListener('deck-command', e => { if (typeof e.detail === 'string') command(e.detail) })
	return {
		continuity, closed, close, clearHistoryView, renderHistory, update, sync, stop, suspend, focus, command, addSplit, edit,
		setVisible: sessions => { visible = sessions },
		ownerName: s => owner(readingKey(s))?.name,
		list: () => isDesktop() ? paneTabs(current, current.active).map(find).filter(available) : visible,
		live: () => mounted.has(current.active),
		reading: s => current.active === readingKey(s) && mounted.get(current.active)?.terminal?.atBottom(),
		id: () => current.id,
		navigate(spaceId) {
			restore = failed = null
			const space = spaces.find(item => item.id === spaceId)
			if (space && space !== current) {
				current = space
				save()
			}
		},
		reset() {
			clearHistoryView()
			stop()
			restore = failed = null
			current = normalize({autoName:true})
			spaces = [current]
			visible = []
			continuity.reset()
			save(false)
		},
	}
}
