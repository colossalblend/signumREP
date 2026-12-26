import SwiftUI
import UIKit

@MainActor
final class SignumAppDelegate: NSObject, UIApplicationDelegate {
    func application(_ application: UIApplication, handleEventsForBackgroundURLSession identifier: String,
                     completionHandler: @escaping () -> Void) {
        TransferStore.shared.handleBackgroundEvents(identifier: identifier, completion: completionHandler)
    }
}

@main
struct SignumApp: App {
    @UIApplicationDelegateAdaptor(SignumAppDelegate.self) private var appDelegate
    @StateObject private var transfers = TransferStore.shared
    @AppStorage("signum.appearance") private var appearance = "system"
    @AppStorage("signum.accent") private var accent = SignumAccent.indigo.rawValue

    var body: some Scene {
        WindowGroup {
            SignumRoot()
                .environmentObject(transfers)
                .tint((SignumAccent(rawValue: accent) ?? .indigo).color)
                .preferredColorScheme(appearance == "dark" ? .dark : appearance == "light" ? .light : nil)
        }
    }
}

private struct ImportActionKey: EnvironmentKey {
    static let defaultValue: () -> Void = {}
}

extension EnvironmentValues {
    var openSignumImport: () -> Void {
        get { self[ImportActionKey.self] }
        set { self[ImportActionKey.self] = newValue }
    }
}

private enum SectionID: String { case catalog, add, library, settings }

struct SignumRoot: View {
    @EnvironmentObject private var transfers: TransferStore
    @State private var section = SectionID.catalog
    @State private var documentError = false
    @State private var libraryPath: [UUID] = []

    private var running: Int {
        transfers.jobs.filter { $0.inProgress }.count
    }

    var body: some View {
        TabView(selection: $section) {
            CatalogView()
                .tabItem { Label("Каталог", systemImage: "square.grid.2x2") }.tag(SectionID.catalog)
            SignumImportView(showLibrary: openLibrary)
                .tabItem { Label("Добавить", systemImage: "plus.circle") }.tag(SectionID.add)
            SignumLibraryView(path: $libraryPath, add: { section = .add })
                .tabItem { Label("Медиатека", systemImage: "square.stack.3d.up") }
                .badge(running).tag(SectionID.library)
            SignumSettingsView()
                .tabItem { Label("Настройки", systemImage: "gearshape") }.tag(SectionID.settings)
        }
        .environment(\.openSignumImport, { section = .add })
        .onOpenURL { url in
            guard url.isFileURL, url.pathExtension.lowercased() == "ipa" else {
                documentError = true
                return
            }
            transfers.importFile(url)
            openLibrary()
        }
        .alert("Нужен файл IPA", isPresented: $documentError) {
            Button("Понятно", role: .cancel) {}
        } message: { Text("Откройте приложение с расширением .ipa или добавьте ссылку на загрузку.") }
    }

    private func openLibrary() {
        libraryPath.removeAll()
        section = .library
    }
}

enum SignumAccent: String, CaseIterable, Identifiable {
    case indigo, ocean, mint, rose, violet
    var id: String { rawValue }
    var color: Color {
        switch self {
        case .indigo: .accentColor
        case .ocean: .blue
        case .mint: .teal
        case .rose: .pink
        case .violet: .purple
        }
    }
    var title: String {
        switch self {
        case .indigo: "Signum"
        case .ocean: "Синий"
        case .mint: "Бирюзовый"
        case .rose: "Розовый"
        case .violet: "Фиолетовый"
        }
    }
}
