import StoreKit
import SwiftUI
import UIKit

@MainActor
struct AppleStoreSearchView: View {
    private enum Phase {
        case idle, loading, invalid, failed
        case results([StoreSearchApp])
    }

    @State private var query = ""
    @State private var suggested = StoreSearchRegion.current(storefront: nil, locale: Locale.current.region?.identifier)
    @State private var selected: String?
    @State private var phase = Phase.idle
    @State private var searchTask: Task<Void, Never>?

    private var country: String { selected ?? suggested }
    private var term: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        List {
            Picker("Магазин", selection: Binding(get: { country }, set: { code in
                guard country != code else { return }
                reset()
                selected = code
            })) {
                ForEach(StoreSearchRegion.choices(including: suggested), id: \.self) { code in
                    Text(Locale(identifier: "ru").localizedString(forRegionCode: code) ?? code).tag(code)
                }
            }
            .pickerStyle(.menu)

            Section {
                if case .results(let apps) = phase, !apps.isEmpty {
                    ForEach(apps) { StoreSearchRow(app: $0) }
                } else {
                    status.listRowBackground(Color.clear)
                }
            }
        }
        .listStyle(.insetGrouped)
        .navigationTitle("App Store")
        .navigationBarTitleDisplayMode(.inline)
        .searchable(text: Binding(get: { query }, set: { text in
            guard query != text else { return }
            reset()
            query = text
        }), placement: .navigationBarDrawer(displayMode: .always), prompt: "Название или разработчик")
        .autocorrectionDisabled()
        .onSubmit(of: .search) { submit() }
        .toolbar {
            ToolbarItem(placement: .topBarTrailing) {
                Button("Найти") { submit() }
                    .disabled(term.isEmpty || searchTask != nil)
            }
        }
        .task {
            guard let store = await Storefront.current, !Task.isCancelled, selected == nil else { return }
            suggested = StoreSearchRegion.current(storefront: store.countryCode, locale: Locale.current.region?.identifier)
        }
        .onDisappear { reset() }
    }

    @ViewBuilder
    private var status: some View {
        switch phase {
        case .idle:
            ContentUnavailableView("Поиск приложений", systemImage: "magnifyingglass",
                                   description: Text("Введите название или имя разработчика. Запрос отправится в Apple только после нажатия «Найти»."))
        case .loading:
            ProgressView("Поиск в App Store…").frame(maxWidth: .infinity)
        case .results:
            ContentUnavailableView("Ничего не найдено", systemImage: "magnifyingglass",
                                   description: Text("Измените запрос или выберите другой магазин и нажмите «Найти»."))
        case .invalid:
            ContentUnavailableView("Проверьте запрос", systemImage: "text.magnifyingglass",
                                   description: Text("Сократите запрос и уберите переносы строк."))
        case .failed:
            ContentUnavailableView {
                Label("Поиск недоступен", systemImage: "wifi.exclamationmark")
            } description: {
                Text("Не удалось получить результаты от Apple. Проверьте подключение к интернету.")
            } actions: {
                Button("Повторить") { submit() }.buttonStyle(.bordered)
            }
        }
    }

    private func reset() {
        searchTask?.cancel()
        searchTask = nil
        phase = .idle
    }

    private func submit() {
        guard !term.isEmpty else { return }
        reset()
        selected = country
        phase = .loading
        searchTask = Task { [term, country] in
            do {
                let apps = try await StoreSearchAPI.search(term: term, country: country)
                guard !Task.isCancelled else { return }
                phase = .results(apps)
            } catch {
                guard !Task.isCancelled else { return }
                phase = (error as? URLError)?.code == .badURL ? .invalid : .failed
            }
            searchTask = nil
        }
    }
}

@MainActor
private struct StoreSearchRow: View {
    let app: StoreSearchApp
    @Environment(\.dynamicTypeSize) private var typeSize
    @State private var image: UIImage?

    var body: some View {
        let layout = typeSize.isAccessibilitySize
            ? AnyLayout(VStackLayout(alignment: .leading, spacing: 8))
            : AnyLayout(HStackLayout(spacing: 12))
        AppStoreProductButton(url: app.storeURL) {
            layout {
                icon
                VStack(alignment: .leading, spacing: 4) {
                    Text(app.title).font(.body.weight(.medium)).foregroundStyle(.primary)
                    if let developer = app.developer {
                        Text(developer).font(.subheadline).foregroundStyle(.secondary)
                    }
                    HStack(alignment: .firstTextBaseline, spacing: 4) {
                        if let minimum = app.minimum {
                            let compatible = minimum <= .current
                            Image(systemName: compatible ? "checkmark.circle" : "exclamationmark.circle")
                                .font(.subheadline)
                                .accessibilityLabel(compatible ? "Подходит для вашей iOS" : "Нужно обновить iOS")
                        }
                        CatalogMetadata(version: app.version, minimum: app.minimum)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                Image(systemName: "arrow.up.right.square").foregroundStyle(.tint).accessibilityHidden(true)
            }
            .padding(.vertical, 4)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .combine)
        .accessibilityHint("Открывает страницу приложения в App Store")
    }

    private var icon: some View {
        RoundedRectangle(cornerRadius: 12, style: .continuous)
            .fill(.quaternary)
            .frame(width: 52, height: 52)
            .overlay {
                if let image {
                    Image(uiImage: image).resizable().scaledToFill()
                } else {
                    Image(systemName: "app").font(.title2).foregroundStyle(.secondary)
                }
            }
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .accessibilityHidden(true)
            .task(id: app.artwork) {
                image = nil
                guard let url = app.artwork, let data = try? await StoreSearchAPI.icon(url),
                      !Task.isCancelled else { return }
                image = UIImage(data: data)
            }
    }
}
