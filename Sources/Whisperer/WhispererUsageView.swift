import SwiftUI

/// Read-only, Mac-local plan windows. Each row has its own source and reset.
struct WhispererUsageView: View {
    var preview: [String: WhispererUsage]? = nil
    private let bridge = WhispererBridge.shared
    private let providers = ["codex", "claude", "agy"]

    static var title: String { String(localized: "whisperer.usage.title", defaultValue: "Subscription usage") }
    private var unknown: String { String(localized: "settings.computerUse.permission.unknown", defaultValue: "Unknown") }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack {
                Label(Self.title, systemImage: "gauge.with.dots.needle.50percent").font(.headline)
                Spacer()
                if !bridge.pendingUsage.isEmpty { ProgressView().controlSize(.small) }
                Button(String(localized: "cloudTree.menu.refresh", defaultValue: "Refresh")) {
                    bridge.refreshUsage(force: true)
                }
                .disabled(!bridge.pendingUsage.isEmpty)
                .accessibilityIdentifier("whisperer.refreshUsage")
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
            Divider()
            TimelineView(.periodic(from: .now, by: 5)) { clock in
                ScrollView {
                    VStack(alignment: .leading, spacing: 13) {
                        ForEach(providers, id: \.self) { provider in
                            if provider != providers.first { Divider() }
                            providerSection(provider, now: Int64(clock.date.timeIntervalSince1970 * 1000))
                        }
                    }
                    .padding(16)
                }
            }
            Divider()
            Text(String(localized: "whisperer.usage.note", defaultValue: "Mac only. Remaining allowance does not authorize spending."))
                .font(.caption).foregroundStyle(.secondary)
                .fixedSize(horizontal: false, vertical: true).padding(.horizontal, 16).padding(.vertical, 10)
        }
        .frame(width: 370, height: 576)
        .onAppear { if preview == nil { bridge.refreshUsage() } }
    }

    private func providerSection(_ id: String, now: Int64) -> some View {
        let reading = (preview ?? bridge.usage)[id]
        let name = id == "agy" ? "Antigravity" : (id == "claude" ? "Claude Code" : "Codex")
        let source = switch reading?.source ?? id {
        case "codex": "account/rateLimits/read"
        case "agy": "agy usage --json"
        case "statusline": "statusLine"
        default: "/usage"
        }
        return VStack(alignment: .leading, spacing: 7) {
            HStack {
                Text(verbatim: name).fontWeight(.semibold)
                Spacer()
                if let reading {
                    if reading.stale(at: now) {
                        Text(String(localized: "cloudTree.resources.stale", defaultValue: "Stale")).foregroundStyle(.orange)
                    }
                    Text(Date(timeIntervalSince1970: Double(reading.updatedAt) / 1000), style: .time)
                        .font(.caption).foregroundStyle(.secondary)
                }
            }
            Text(verbatim: source).font(.caption.monospaced()).foregroundStyle(.secondary)
            if let reading {
                if let reason = reading.reason {
                    Text(problem(reason)).font(.callout).foregroundStyle(.secondary)
                    if id == "codex" && reason != "missing" {
                        Text(String(localized: "whisperer.usage.manual", defaultValue: "Run /status in Codex to check your limits."))
                            .font(.callout).foregroundStyle(.secondary)
                    }
                }
                if id == "codex" {
                    policy(String(localized: "whisperer.usage.included", defaultValue: "Included usage"),
                           reading.ordinaryUsageAllowed.map { $0 ? String(localized: "feed.badge.allowed", defaultValue: "Allowed") :
                                String(localized: "whisperer.usage.blocked", defaultValue: "Blocked") } ?? unknown,
                           warning: reading.ordinaryUsageAllowed == false)
                    if let resets = reading.resetCredits {
                        policy(String(localized: "whisperer.usage.resetCredits", defaultValue: "Reset credits"), String(resets))
                    }
                }
                ForEach(Array(reading.groups.enumerated()), id: \.offset) { _, group in
                    if let label = group.name { Text(verbatim: label).font(.callout.weight(.medium)) }
                    ForEach(Array(group.buckets.enumerated()), id: \.offset) { _, bucket in
                        window(bucket, now: now)
                    }
                    if id == "codex" { controls(group, now: now) }
                }
            } else if bridge.stopped {
                Text(WhispererMachineDetails.failure("bridge")).font(.callout)
            } else {
                Text(String(localized: "browser.popup.loadingTitle", defaultValue: "Loading…")).foregroundStyle(.secondary)
            }
        }
    }

    @ViewBuilder private func controls(_ group: WhispererUsage.Group, now: Int64) -> some View {
        let unlimited = String(localized: "whisperer.usage.unlimited", defaultValue: "Unlimited")
        let reached = String(localized: "whisperer.usage.reached", defaultValue: "Reached")
        let clear = String(localized: "whisperer.usage.notReached", defaultValue: "Not reached")
        let spend = group.spendControlReached.map { $0 ? reached : clear } ?? unknown
        let balance = group.unlimitedCredits == true ? unlimited :
            group.creditBalance ?? group.hasCredits.map { $0 ? String(localized: "machines.activity.ready", defaultValue: "Ready") :
                String(localized: "diffViewer.none", defaultValue: "None") } ?? unknown
        VStack(spacing: 3) {
            policy(String(localized: "whisperer.usage.spend", defaultValue: "Spend control"), spend,
                   warning: group.spendControlReached == true)
            if let amount = group.spendRemaining, group.unlimitedSpend != true {
                policy(String(localized: "whisperer.usage.cap", defaultValue: "Spend limit remaining"),
                       (group.spendResetAt ?? Int64.max) > now ? WhispererUsage.percent(amount) : unknown)
            }
            policy(String(localized: "whisperer.usage.credits", defaultValue: "Credits"), balance)
            if group.reached != nil {
                Text(String(localized: "whisperer.usage.unavailable", defaultValue: "A provider limit applies. Check /status."))
                    .font(.caption).foregroundStyle(.orange)
            }
        }
    }

    private func policy(_ name: String, _ value: String, warning: Bool = false) -> some View {
        HStack(alignment: .firstTextBaseline) {
            Text(name).foregroundStyle(.secondary)
            Spacer(minLength: 6)
            Text(verbatim: value).foregroundStyle(warning ? Color.orange : .primary)
        }
        .font(.caption)
    }

    private func window(_ row: WhispererUsage.Bucket, now: Int64) -> some View {
        let value = row.value(at: now)
        return VStack(alignment: .leading, spacing: 3) {
            HStack(alignment: .firstTextBaseline) {
                Text(windowName(row)).font(.callout)
                Spacer(minLength: 6)
                Text(display(value)).font(.callout.weight(.medium)).monospacedDigit()
                    .foregroundStyle(value == .exhausted ? Color.orange : .primary)
            }
            if case .percentage = value, let fraction = row.remainingFraction {
                ProgressView(value: fraction).tint(fraction < 0.1 ? .orange : .accentColor)
                    .accessibilityLabel(Text(String(localized: "agentSession.web.rateLimit.usageRemaining", defaultValue: "Usage remaining")))
            }
            if value != .disabled && value != .expired, let reset = resetText(row) {
                HStack(spacing: 3) {
                    Text(String(localized: "agentSession.web.rateLimit.resets", defaultValue: "resets"))
                    Text(verbatim: reset)
                }
                .font(.caption).foregroundStyle(.secondary)
            }
        }
        .padding(.vertical, 1)
    }

    private func resetText(_ row: WhispererUsage.Bucket) -> String? {
        guard let time = row.resetAt else { return row.resetLabel }
        return Date(timeIntervalSince1970: Double(time) / 1000).formatted(date: .abbreviated, time: .shortened)
    }

    private func windowName(_ row: WhispererUsage.Bucket) -> String {
        let weekly = String(localized: "agentSession.web.rateLimit.weekly", defaultValue: "Weekly")
        if row.minutes == 10080 { return weekly }
        if let minutes = row.minutes, minutes > 0 {
            return Duration.seconds(Double(minutes) * 60).formatted(.units(allowed: [.days, .hours, .minutes], width: .abbreviated))
        }
        let label: String
        switch row.id {
        case "week": label = weekly
        case "month": label = String(localized: "agentSession.web.rateLimit.monthly", defaultValue: "Monthly")
        case "session": label = String(localized: "whisperer.usage.session", defaultValue: "Current session")
        case "primary": label = String(localized: "agentSession.web.rateLimit.primary", defaultValue: "Primary")
        case "secondary": label = String(localized: "agentSession.web.rateLimit.secondary", defaultValue: "Secondary")
        default: return row.name ?? row.id ?? unknown
        }
        return [label, row.name].compactMap { $0 }.joined(separator: " · ")
    }

    private func display(_ value: WhispererUsage.Bucket.Value) -> String {
        switch value {
        case .disabled: return String(localized: "simulator.camera.source.disabled", defaultValue: "Disabled")
        case .exhausted: return String(localized: "whisperer.usage.exhausted", defaultValue: "Exhausted")
        case .expired: return String(localized: "whisperer.usage.expired", defaultValue: "Reset passed · refresh")
        case .unknown: return unknown
        case .remaining(let count, let total): return String(count) + (total.map { " / \($0)" } ?? "")
        case .percentage(let value):
            return String(format: String(localized: "whisperer.usage.left", defaultValue: "%@ left"), value)
        }
    }

    private func problem(_ reason: String) -> String {
        switch reason {
        case "missing": String(localized: "whisperer.usage.missing", defaultValue: "CLI not installed")
        case "trust": String(localized: "whisperer.usage.trust", defaultValue: "Folder trust required. Check /usage in Claude Code.")
        case "login": String(localized: "whisperer.usage.login", defaultValue: "Sign in with the local CLI.")
        case "timeout": WhispererMachineDetails.failure("timeout")
        default: String(localized: "cloudTree.resources.unavailable", defaultValue: "Unavailable")
        }
    }
}
