import SwiftUI

@MainActor
struct CatalogView: View {
    @State private var store = CatalogStore()
    @State private var query = CatalogQuery()
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        NavigationStack {
            List {
                if let feed = store.feed {
                    if let notice = store.notice {
                        Section {
                            VStack(alignment: .leading, spacing: 8) {
                                Label(notice, systemImage: "exclamationmark.circle")
                                    .font(.subheadline)
                                retryButton
                            }
                        }
                    }
                    content(feed)
                } else if let notice = store.notice {
                    ContentUnavailableView {
                        Label("Каталог недоступен", systemImage: "wifi.exclamationmark")
                    } description: {
                        Text(notice)
                    } actions: {
                        retryButton
                    }
                    .listRowBackground(Color.clear)
                } else {
                    ProgressView("Загрузка каталога…")
                        .frame(maxWidth: .infinity)
                        .listRowBackground(Color.clear)
                }
            }
            .listStyle(.insetGrouped)
            .navigationTitle("Каталог")
            .navigationBarTitleDisplayMode(.large)
            .navigationDestination(for: CatalogApp.self) { app in
                CatalogDetailView(app: app, store: store)
            }
            .searchable(text: $query.search, prompt: "Название или другое имя")
            .toolbar {
                ToolbarItem(placement: .topBarLeading) {
                    Image("LaunchMark").resizable().scaledToFit().frame(width: 26, height: 26)
                        .accessibilityLabel("Signum")
                }
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Button {
                        query.favoritesOnly.toggle()
                    } label: {
                        Label("Избранное", systemImage: query.favoritesOnly ? "heart.fill" : "heart")
                    }
                    .accessibilityValue(query.favoritesOnly ? "Включено" : "Выключено")
                    filters
                }
            }
            .refreshable { await store.refresh() }
            .task { await store.refresh(ifNeeded: true) }
        }
    }

    private var retryButton: some View {
        Button("Повторить", systemImage: "arrow.clockwise") {
            Task { await store.refresh() }
        }
        .buttonStyle(.borderless)
        .disabled(store.isLoading)
    }

    private var filters: some View {
        Menu {
            Picker("Раздел", selection: $query.category) {
                Text("Все разделы").tag(nil as String?)
                ForEach(store.feed?.groups ?? []) { group in
                    Text(group.title).tag(Optional(group.id))
                }
            }
            .pickerStyle(.menu)

            Section("Совместимость · iOS \(CatalogIOS.current.label)") {
                Picker("Совместимость", selection: $query.compatibility) {
                    ForEach(CatalogCompatibility.allCases, id: \.self) { value in
                        Text(value.rawValue).tag(value)
                    }
                }
                .pickerStyle(.inline)
            }

            Section("Сортировка") {
                Picker("Сортировка", selection: $query.order) {
                    ForEach(CatalogOrder.allCases, id: \.self) { value in
                        Text(value.rawValue).tag(value)
                    }
                }
                .pickerStyle(.inline)
            }
            if query != CatalogQuery() {
                Button("Сбросить всё", systemImage: "arrow.counterclockwise") { query = CatalogQuery() }
            }
        } label: {
            Label("Фильтры и сортировка", systemImage: "line.3.horizontal.decrease.circle")
        }
        .disabled(store.feed == nil)
    }

    @ViewBuilder
    private func content(_ feed: CatalogFeed) -> some View {
        let sections = query.sections(in: feed, favorites: store.favorites)
        if query == CatalogQuery() {
            Section {
                NavigationLink { AppleStoreSearchView() } label: {
                    HStack(spacing: 14) {
                        Image(systemName: "magnifyingglass")
                            .font(.title2.weight(.semibold))
                            .foregroundStyle(.white)
                            .frame(width: 48, height: 48)
                            .background(LinearGradient(colors: [Color(red: 0.21, green: 0.55, blue: 1), .indigo],
                                                       startPoint: .topLeading, endPoint: .bottomTrailing),
                                        in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Поиск в App Store").font(.headline)
                            Text("Приложения за пределами каталога").font(.subheadline).foregroundStyle(.secondary)
                        }
                    }
                    .padding(.vertical, 6)
                }.accessibilityIdentifier("catalog.store")
            }
        }
        let active = [
            query.favoritesOnly ? "Избранное" : nil,
            feed.groups.first { $0.id == query.category }?.title,
            query.compatibility == .all ? nil : query.compatibility.rawValue,
            query.order == .groups ? nil : query.order.rawValue
        ].compactMap { $0 }
        if !active.isEmpty {
            HStack(spacing: 12) {
                Text(active.joined(separator: " · ")).font(.subheadline.weight(.medium))
                Spacer(minLength: 0)
                Button {
                    query = CatalogQuery(search: query.search)
                } label: {
                    Label("Сбросить фильтры", systemImage: "xmark.circle.fill")
                        .labelStyle(.iconOnly)
                        .font(.title2)
                        .frame(minWidth: 44, minHeight: 44)
                }
                .buttonStyle(.borderless)
            }
            .listRowInsets(EdgeInsets())
            .listRowBackground(Color.clear)
        }
        if sections.isEmpty {
            let emptyFavorites = query.favoritesOnly && store.favorites.isDisjoint(with: feed.apps.map(\.id))
            ContentUnavailableView {
                Label(emptyFavorites ? "Избранное пусто" : "Ничего не найдено",
                      systemImage: emptyFavorites ? "heart" : "magnifyingglass")
            } description: {
                Text(emptyFavorites
                     ? "Откройте карточку приложения и нажмите на сердце, чтобы сохранить её здесь."
                     : "Попробуйте другое название или снимите фильтры.")
            } actions: {
                Button("Показать все приложения") { query = CatalogQuery() }
                NavigationLink("Найти в App Store") { AppleStoreSearchView() }
            }
            .listRowBackground(Color.clear)
        }
        ForEach(sections) { section in
            Section {
                if section.featured && !typeSize.isAccessibilitySize {
                    featured(section.apps)
                } else {
                    ForEach(section.apps) { app in
                        let favorite = store.favorites.contains(app.id)
                        NavigationLink(value: app) {
                            CatalogRow(app: app, favorite: favorite)
                        }
                        .accessibilityIdentifier("catalog.card.\(app.id)")
                        .swipeActions {
                            CatalogFavoriteButton(favorite: favorite) { store.toggleFavorite(app.id) }
                                .tint(Color.accentColor)
                        }
                    }
                }
            } header: {
                HStack {
                    Text(section.title).font(.headline).foregroundStyle(.primary)
                    Spacer()
                    Text(section.apps.count, format: .number).monospacedDigit()
                }
                .textCase(nil)
                .accessibilityElement(children: .combine)
            }
        }
    }

    private func featured(_ apps: [CatalogApp]) -> some View {
        ScrollView(.horizontal) {
            HStack(alignment: .top, spacing: 12) {
                ForEach(apps) { app in
                    NavigationLink(value: app) {
                        VStack(spacing: 8) {
                            CatalogIcon(app: app, size: 76)
                            Text(app.title)
                                .font(.subheadline.weight(.medium))
                                .multilineTextAlignment(.center)
                        }
                        .containerRelativeFrame(.horizontal, count: 3, span: 1, spacing: 12)
                        .contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("catalog.card.\(app.id)")
                    .contextMenu {
                        CatalogFavoriteButton(favorite: store.favorites.contains(app.id)) {
                            store.toggleFavorite(app.id)
                        }
                    }
                }
            }
        }
        .scrollIndicators(.hidden)
        .listRowInsets(EdgeInsets(top: 8, leading: 0, bottom: 4, trailing: 0))
        .listRowBackground(Color.clear)
    }
}

private struct CatalogRow: View {
    let app: CatalogApp
    let favorite: Bool

    var body: some View {
        HStack(spacing: 12) {
            CatalogIcon(app: app, size: 52)
            VStack(alignment: .leading, spacing: 4) {
                Text(app.title).font(.body.weight(.medium))
                CatalogMetadata(version: app.version, minimum: app.minimum)
                if app.inviteURL != nil {
                    Label("TestFlight", systemImage: "airplane").font(.caption).foregroundStyle(.tint)
                }
            }
            if favorite {
                Spacer(minLength: 0)
                Image(systemName: "heart.fill")
                    .foregroundStyle(.tint)
                    .accessibilityLabel("В избранном")
            }
        }
        .padding(.vertical, 4)
        .accessibilityElement(children: .combine)
    }
}

struct CatalogIcon: View {
    let app: CatalogApp
    let size: CGFloat

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: size * 0.23, style: .continuous)
        AsyncImage(url: app.icon) { phase in
            if let image = phase.image {
                image.resizable().scaledToFill()
            } else {
                Color.accentColor.opacity(0.12).overlay {
                    Text(String(app.title.prefix(1)))
                        .font(.system(size: size * 0.46, weight: .semibold))
                        .foregroundStyle(.tint)
                }
            }
        }
        .frame(width: size, height: size)
        .clipShape(shape)
        .overlay { shape.strokeBorder(.primary.opacity(0.08), lineWidth: 0.5) }
        .accessibilityHidden(true)
    }
}

struct CatalogMetadata: View {
    let version: String?
    let minimum: CatalogIOS?

    var body: some View {
        let requirement = minimum.map { $0 > .current ? "Нужна iOS \($0.label)" : "iOS \($0.label)+" }
            ?? "Версия iOS не указана"
        let number = version.flatMap { $0.isEmpty ? nil : "Версия \($0)" }
        Text([number, requirement].compactMap { $0 }.joined(separator: " · "))
            .font(.subheadline)
            .foregroundStyle(.secondary)
    }
}

struct CatalogFavoriteButton: View {
    let favorite: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Label(favorite ? "Убрать из избранного" : "В избранное",
                  systemImage: favorite ? "heart.fill" : "heart")
        }
    }
}
