// Hoffle's actions for Shortcuts and Siri, and a small widget with buttons. The extension is
// sandboxed and holds no session: it only asks the running app, by distributed notification
// (src/mac/commands.rs), and starts the app first when it is not running. A web page cannot send
// those, which is why "unmute" is here and not among the hoffle:// links.
import AppIntents
import AppKit
import SwiftUI
import WidgetKit

/// "online.hoffle.gpui" for "online.hoffle.gpui.intents".
let hostID = (Bundle.main.bundleIdentifier ?? "online.hoffle.gpui.intents")
    .split(separator: ".").dropLast().joined(separator: ".")

func tell(_ command: String) async throws {
    if NSRunningApplication.runningApplications(withBundleIdentifier: hostID).isEmpty {
        guard let app = NSWorkspace.shared.urlForApplication(withBundleIdentifier: hostID) else { throw HoffleError.notInstalled }
        _ = try await NSWorkspace.shared.openApplication(at: app, configuration: NSWorkspace.OpenConfiguration())
        // Time to sign in and load the servers before the command arrives.
        try await Task.sleep(for: .seconds(6))
    }
    DistributedNotificationCenter.default().postNotificationName(
        Notification.Name(hostID + ".command"), object: command, userInfo: nil, deliverImmediately: true)
}

enum HoffleError: Error, CustomLocalizedStringResourceConvertible {
    case notInstalled
    var localizedStringResource: LocalizedStringResource { "Hoffle is not installed." }
}

struct MuteIntent: AppIntent {
    static var title: LocalizedStringResource = "Mute Hoffle"
    static var description = IntentDescription("Mutes your microphone in the Hoffle voice room you are in.")
    func perform() async throws -> some IntentResult { try await tell("mute"); return .result() }
}

struct UnmuteIntent: AppIntent {
    static var title: LocalizedStringResource = "Unmute Hoffle"
    static var description = IntentDescription("Opens your microphone in the Hoffle voice room you are in.")
    func perform() async throws -> some IntentResult { try await tell("unmute"); return .result() }
}

struct LeaveVoiceIntent: AppIntent {
    static var title: LocalizedStringResource = "Leave Hoffle Voice Room"
    func perform() async throws -> some IntentResult { try await tell("leave"); return .result() }
}

struct JoinRoomIntent: AppIntent {
    static var title: LocalizedStringResource = "Join Hoffle Voice Room"
    static var description = IntentDescription("Joins a voice room by its name, with your microphone muted.")
    @Parameter(title: "Room name") var room: String
    static var parameterSummary: some ParameterSummary { Summary("Join \(\.$room) in Hoffle") }
    func perform() async throws -> some IntentResult { try await tell("join/" + room); return .result() }
}

enum HoffleStatus: String, AppEnum {
    case online, idle, dnd, invisible
    static var typeDisplayRepresentation: TypeDisplayRepresentation = "Status"
    static var caseDisplayRepresentations: [HoffleStatus: DisplayRepresentation] = [
        .online: "Online", .idle: "Idle", .dnd: "Do Not Disturb", .invisible: "Invisible",
    ]
}

struct SetStatusIntent: AppIntent {
    static var title: LocalizedStringResource = "Set Hoffle Status"
    @Parameter(title: "Status") var status: HoffleStatus
    static var parameterSummary: some ParameterSummary { Summary("Set Hoffle status to \(\.$status)") }
    func perform() async throws -> some IntentResult { try await tell("status/" + status.rawValue); return .result() }
}

/// Phrases Siri knows without setting anything up.
struct HofflePhrases: AppShortcutsProvider {
    static var appShortcuts: [AppShortcut] {
        AppShortcut(intent: MuteIntent(), phrases: ["Mute \(.applicationName)"], shortTitle: "Mute", systemImageName: "mic.slash")
        AppShortcut(intent: UnmuteIntent(), phrases: ["Unmute \(.applicationName)"], shortTitle: "Unmute", systemImageName: "mic")
        AppShortcut(intent: LeaveVoiceIntent(), phrases: ["Leave the \(.applicationName) room"], shortTitle: "Leave room", systemImageName: "phone.down")
        AppShortcut(intent: SetStatusIntent(), phrases: ["Set my \(.applicationName) status to \(\.$status)"], shortTitle: "Status", systemImageName: "circle.fill")
    }
}

struct Entry: TimelineEntry { let date: Date }

struct Provider: TimelineProvider {
    func placeholder(in context: Context) -> Entry { Entry(date: .now) }
    func getSnapshot(in context: Context, completion: @escaping (Entry) -> Void) { completion(Entry(date: .now)) }
    func getTimeline(in context: Context, completion: @escaping (Timeline<Entry>) -> Void) {
        completion(Timeline(entries: [Entry(date: .now)], policy: .never))
    }
}

/// Buttons only: showing who is in a room would need data shared with the app (an app group).
struct VoiceWidget: Widget {
    var body: some WidgetConfiguration {
        StaticConfiguration(kind: "online.hoffle.voice", provider: Provider()) { _ in
            VStack(alignment: .leading, spacing: 8) {
                Text("Hoffle").font(.headline)
                Button(intent: MuteIntent()) { Label("Mute", systemImage: "mic.slash") }
                Button(intent: UnmuteIntent()) { Label("Unmute", systemImage: "mic") }
                Button(intent: LeaveVoiceIntent()) { Label("Leave", systemImage: "phone.down") }
            }
            .containerBackground(.fill.tertiary, for: .widget)
        }
        .configurationDisplayName("Hoffle voice")
        .description("Mute, unmute and leave the voice room.")
        .supportedFamilies([.systemSmall])
    }
}

@main struct HoffleWidgets: WidgetBundle {
    var body: some Widget { VoiceWidget() }
}
