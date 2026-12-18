import SwiftUI

/// Badge picker for fans entry. From Gold 2 up every badge needs 24,000, so "X / 24,000"
/// doesn't say which badge you're on; shown only when `required` is ambiguous.
struct FansBadgePicker: View {
    let requiredText: String
    @Binding var badge: Int?

    private var choices: [Int] {
        guard let y = Int(requiredText.trimmingCharacters(in: .whitespaces)) else { return [] }
        return fansBadges(forRequired: y)
    }

    var body: some View {
        if choices.count > 1 {
            Picker("Badge", selection: $badge) {
                Text("Pick your badge").tag(Int?.none)
                ForEach(choices, id: \.self) { n in
                    Text(worldTourFansThresholds[n - 1].badge).tag(Int?.some(n))
                }
            }
        }
    }
}

/// The badge to pass to `fansTotal` for a "Y": the picked one when Y is ambiguous, else nil.
func fansBadgeArgument(requiredText: String, picked: Int?) -> Int? {
    guard let y = Int(requiredText.trimmingCharacters(in: .whitespaces)) else { return nil }
    return fansBadges(forRequired: y).count > 1 ? picked : nil
}
