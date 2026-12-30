import Foundation

/// An observation of one Mac account. Never authorize work from this model.
struct WhispererUsage: Decodable, Equatable, Sendable {
    struct Bucket: Decodable, Equatable, Sendable {
        let id: String?
        let name: String?
        let minutes: Int?
        let remainingFraction: Double?
        let remainingCount: Int?
        let limitCount: Int?
        let disabled: Bool?
        let resetAt: Int64?
        let resetLabel: String?

        enum Value: Equatable {
            case disabled, expired, unknown, exhausted, percentage(String), remaining(Int, Int?)
        }

        func value(at now: Int64) -> Value {
            if disabled == true { return .disabled }
            if let resetAt, resetAt <= now { return .expired }
            if let amount = remainingFraction, (0...1).contains(amount) {
                if amount == 0 { return .exhausted }
                return .percentage(WhispererUsage.percent(amount))
            }
            if let count = remainingCount, count >= 0 {
                return count == 0 ? .exhausted : .remaining(count, limitCount)
            }
            return .unknown
        }
    }

    struct Group: Decodable, Equatable, Sendable {
        let name: String?
        let buckets: [Bucket]
        let spendControlReached: Bool?
        let spendRemaining: Double?
        let spendResetAt: Int64?
        let unlimitedSpend: Bool?
        let hasCredits: Bool?
        let unlimitedCredits: Bool?
        let creditBalance: String?
        let reached: String?
    }

    let provider: String
    let host: String
    let source: String
    let updatedAt: Int64
    let groups: [Group]
    let ordinaryUsageAllowed: Bool?
    let resetCredits: Int?
    let reason: String?

    func stale(at now: Int64) -> Bool {
        updatedAt > now || updatedAt <= now - 90_000
    }

    static func percent(_ amount: Double) -> String {
        if amount > 0 && amount < 0.01 { return "<1%" }
        if amount > 0.99 && amount < 1 { return ">99%" }
        return "\(Int((amount * 100).rounded()))%"
    }
}
