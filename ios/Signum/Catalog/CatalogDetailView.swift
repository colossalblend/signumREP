import SwiftUI

@MainActor
struct CatalogDetailView: View {
    let app: CatalogApp
    let store: CatalogStore
    @Environment(\.openSignumImport) private var openImport
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var detail: CatalogDetail?
    @State private var failed = false
    @State private var attempt = 0

    var body: some View {
        List {
            header
            access
            releases
            if let aliases = app.aliases, !aliases.isEmpty {
                Section("Другие названия") {
                    Text(aliases.joined(separator: ", ")).textSelection(.enabled)
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("Приложение")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                CatalogFavoriteButton(favorite: store.favorites.contains(app.id)) {
                    store.toggleFavorite(app.id)
                }
            }
        }
        .task(id: attempt) {
            guard detail == nil else { return }
            failed = false
            do {
                let result = try await CatalogAPI.detail(id: app.id)
                try Task.checkCancellation()
                detail = result
            } catch {
                if !Task.isCancelled { failed = true }
            }
        }
    }

    private var header: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 12))
            : AnyLayout(HStackLayout(spacing: 16))
        return layout {
            CatalogIcon(app: app, size: 92)
            VStack(alignment: .leading, spacing: 8) {
                Text(app.title)
                    .font(.title2.bold())
                    .accessibilityAddTraits(.isHeader)
                CatalogMetadata(version: app.version, minimum: app.minimum)
                if let minimum = app.minimum, minimum > .current {
                    Text("На устройстве iOS \(CatalogIOS.current.label)").font(.footnote)
                }
            }
        }
        .listRowBackground(Color.clear)
        .listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 8, trailing: 0))
    }

    @ViewBuilder
    private var access: some View {
        switch app.access(detail: detail) {
        case .store(let url):
            Section {
                if let release = detail?.storeRelease(for: app) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(release.title).font(.headline).textSelection(.enabled)
                        CatalogMetadata(version: release.version, minimum: release.minimum)
                    }
                }
                Link(destination: url) {
                    Label("Открыть в App Store", systemImage: "arrow.up.right.square")
                }
            } header: {
                Text("Карточка App Store")
            } footer: {
                Text("Название и версия могут отличаться от каталога. Доступность зависит от региона и версии iOS.")
            }
        case .testFlight(let url):
            Section {
                Link(destination: url) {
                    Label("Открыть в TestFlight", systemImage: "airplane")
                }
            } footer: {
                Text("Возможность присоединиться зависит от срока действия приглашения и числа свободных мест.")
            }
        case .history(let canImport):
            Section {
                VStack(alignment: .leading, spacing: 8) {
                    Label("Проверьте покупки", systemImage: "clock.arrow.circlepath")
                        .font(.headline)
                    Text("Прямой ссылки нет. Если вы загружали приложение раньше, откройте свой профиль в App Store и найдите его в списке приложений. Повторная загрузка доступна не всегда.")
                        .font(.subheadline)
                }
            }
            if canImport {
                Section {
                    Button { openImport() } label: {
                        Label("Открыть IPA", systemImage: "doc.badge.plus")
                    }
                } footer: {
                    Text("Если у вас есть файл подходящей версии, добавьте его в медиатеку Signum.")
                }
            }
        }
    }

    @ViewBuilder
    private var releases: some View {
        if let detail {
            if detail.active && !detail.versions.isEmpty {
                Section {
                    ForEach(Array(detail.versions.enumerated()), id: \.offset) { _, version in
                        VStack(alignment: .leading, spacing: 4) {
                            Text(version.title).font(.body.weight(.medium)).textSelection(.enabled)
                            CatalogMetadata(version: version.version, minimum: version.minimum)
                        }
                        .padding(.vertical, 4)
                        .accessibilityElement(children: .combine)
                    }
                } header: {
                    Text("Названия и версии")
                } footer: {
                    Text("По этим названиям можно искать приложение в покупках. Указана минимальная версия iOS по данным каталога.")
                }
            } else {
                Text("В каталоге нет сведений о версиях.").foregroundStyle(.secondary)
            }
        } else if failed {
            Section("Названия и версии") {
                Text("Не удалось загрузить список версий. Проверьте подключение к интернету.")
                Button("Повторить", systemImage: "arrow.clockwise") { attempt += 1 }
            }
        } else {
            ProgressView("Загрузка версий…")
                .listRowBackground(Color.clear)
        }
    }
}
