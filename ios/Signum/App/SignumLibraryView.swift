import SwiftUI

extension TransferJob {
    var inProgress: Bool { state.isActive }

    var displayTitle: String { metadata?.name ?? name }

    var stateTitle: String {
        switch state {
        case .queued: "В очереди"
        case .downloading: "Загрузка"
        case .inspecting: "Проверяем IPA"
        case .ready: "В медиатеке"
        case .failed: "Ошибка"
        case .cancelled: "Отменено"
        }
    }

    var subtitle: String {
        guard let metadata else { return stateTitle }
        return [metadata.version.map { "Версия \($0)" }, metadata.minimumOS.map { "iOS \($0)+" },
                metadata.fileSize.formatted(.byteCount(style: .file))].compactMap { $0 }.joined(separator: " · ")
    }
}

enum LibraryOrder: String, CaseIterable, Identifiable {
    case date = "Сначала новые"
    case name = "По названию"
    case size = "По размеру"
    var id: String { rawValue }

    func first(_ lhs: TransferJob, _ rhs: TransferJob) -> Bool {
        if lhs.inProgress != rhs.inProgress { return lhs.inProgress }
        switch self {
        case .date: break
        case .name:
            let result = lhs.displayTitle.localizedStandardCompare(rhs.displayTitle)
            if result != .orderedSame { return result == .orderedAscending }
        case .size:
            let left = lhs.metadata?.fileSize ?? lhs.expected ?? lhs.received
            let right = rhs.metadata?.fileSize ?? rhs.expected ?? rhs.received
            if left != right { return left > right }
        }
        return lhs.createdAt > rhs.createdAt
    }
}

struct SignumLibraryView: View {
    @EnvironmentObject private var transfers: TransferStore
    @Binding var path: [UUID]
    let add: () -> Void
    @State private var query = ""
    @State private var order: LibraryOrder = .date
    @State private var deleting: TransferJob?

    private var results: [TransferJob] {
        let term = query.trimmingCharacters(in: .whitespacesAndNewlines)
        return transfers.jobs.filter { job in
            term.isEmpty || [job.name, job.displayTitle, job.metadata?.bundleID ?? "", job.metadata?.version ?? ""]
                .contains { $0.localizedCaseInsensitiveContains(term) }
        }.sorted(by: order.first)
    }

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if transfers.jobs.isEmpty {
                    ContentUnavailableView {
                        Label("Медиатека пуста", systemImage: "square.stack.3d.up")
                    } description: {
                        Text("Откройте IPA из «Файлов», вставьте ссылку или отсканируйте QR-код с компьютера.")
                    } actions: {
                        Button("Добавить IPA", action: add).buttonStyle(.borderedProminent)
                    }
                } else {
                    content.searchable(text: $query, prompt: "Название, версия или Bundle ID")
                }
            }
            .navigationTitle("Медиатека")
            .toolbar {
                ToolbarItemGroup(placement: .topBarTrailing) {
                    Menu {
                        Picker("Порядок", selection: $order) {
                            ForEach(LibraryOrder.allCases) { mode in Text(mode.rawValue).tag(mode) }
                        }
                    } label: { Label("Сортировка", systemImage: "arrow.up.arrow.down") }
                    .disabled(transfers.jobs.isEmpty)
                    Button(action: add) { Label("Добавить IPA", systemImage: "plus") }
                        .accessibilityIdentifier("library.add")
                }
            }
            .navigationDestination(for: UUID.self) { id in TransferDetail(id: id) }
            .alert("Убрать из медиатеки?", isPresented: Binding(get: { deleting != nil }, set: { if !$0 { deleting = nil } }),
                   presenting: deleting) { job in
                Button("Удалить копию", role: .destructive) { transfers.remove(job) }
                Button("Отмена", role: .cancel) {}
            } message: { _ in Text("Оригинал в «Файлах» останется на месте.") }
        }
    }

    @ViewBuilder private var content: some View {
        let entries = results
        if entries.isEmpty {
            ContentUnavailableView.search(text: query)
        } else {
            List {
                Section {
                    ForEach(entries, id: \.id) { job in
                        NavigationLink(value: job.id) { TransferRow(job: job) }
                            .accessibilityIdentifier("library.job.\(job.state.rawValue)")
                            .swipeActions(allowsFullSwipe: false) {
                                if job.inProgress {
                                    Button("Отменить", role: .destructive) { transfers.cancel(job) }
                                } else {
                                    Button("Удалить", role: .destructive) { deleting = job }
                                    if let file = job.fileURL, job.metadata != nil {
                                        ShareLink(item: file) { Label("Поделиться", systemImage: "square.and.arrow.up") }
                                            .tint(.indigo)
                                    }
                                }
                            }
                    }
                } header: {
                    HStack {
                        Text("Файлы: \(entries.count)")
                        Spacer()
                        let total = entries.reduce(Int64.zero) { $0 + ($1.metadata?.fileSize ?? 0) }
                        if total > 0 { Text(total.formatted(.byteCount(style: .file))) }
                    }.textCase(nil)
                }
            }
        }
    }
}

private struct TransferRow: View {
    let job: TransferJob
    var body: some View {
        HStack(spacing: 14) {
            ZStack {
                RoundedRectangle(cornerRadius: 13, style: .continuous).fill(Color.accentColor.opacity(0.11))
                if let name = job.metadata?.name, let initial = name.first {
                    Text(String(initial).uppercased()).font(.title2.bold()).foregroundStyle(.tint)
                } else {
                    Image(systemName: job.errorMessage == nil ? "doc.zipper" : "exclamationmark.triangle")
                        .font(.title2).foregroundStyle(.tint)
                }
            }.frame(width: 50, height: 50).accessibilityHidden(true)
            VStack(alignment: .leading, spacing: 5) {
                Text(job.displayTitle).font(.headline).lineLimit(2)
                Text(job.subtitle).font(.subheadline).foregroundStyle(.secondary)
                if job.inProgress { TransferProgress(job: job) }
            }
        }.padding(.vertical, 6).accessibilityElement(children: .combine)
    }
}

private struct TransferProgress: View {
    let job: TransferJob
    var body: some View {
        if let expected = job.expected, expected > 0, case .downloading = job.state {
            let fraction = max(0, min(Double(job.received) / Double(expected), 1))
            ProgressView(value: fraction)
            Text("\(job.received.formatted(.byteCount(style: .file))) из \(expected.formatted(.byteCount(style: .file))) · \(fraction.formatted(.percent.precision(.fractionLength(0))))")
                .font(.caption.monospacedDigit()).foregroundStyle(.secondary)
        } else {
            HStack {
                ProgressView().controlSize(.small)
                if job.received > 0 { Text(job.received.formatted(.byteCount(style: .file))).font(.caption.monospacedDigit()) }
            }
        }
    }
}

private struct TransferDetail: View {
    @EnvironmentObject private var transfers: TransferStore
    @Environment(\.dismiss) private var dismiss
    @Environment(\.openSignumImport) private var add
    @State private var confirming = false
    let id: UUID

    var body: some View {
        Group {
            if let job = transfers.jobs.first(where: { $0.id == id }) {
                List {
                    Section {
                        TransferRow(job: job)
                        if job.inProgress {
                            Button("Отменить", role: .destructive) { transfers.cancel(job) }
                        } else if let file = job.fileURL, let info = job.metadata {
                            ShareLink(item: file) { Label("Передать или сохранить IPA", systemImage: "square.and.arrow.up") }
                            NavigationLink { InstallationGuide() } label: {
                                Label("Установка через Signum Desktop", systemImage: "desktopcomputer")
                            }
                            if let required = CatalogIOS.parse(info.minimumOS) {
                                if required > .current {
                                    Label("Нужна iOS \(required.label) или новее", systemImage: "exclamationmark.triangle")
                                        .foregroundStyle(.orange)
                                } else {
                                    Label("Версия iOS подходит", systemImage: "checkmark.circle").foregroundStyle(.green)
                                }
                            }
                            LabeledContent("Размер", value: info.fileSize.formatted(.byteCount(style: .file)))
                        } else {
                            if let message = job.errorMessage { Text(message).font(.subheadline).foregroundStyle(.secondary) }
                            Button("Повторить") { transfers.retry(job) }
                            Button("Выбрать другой источник", action: add)
                        }
                    }
                    if let info = job.metadata {
                        Section("Сведения") {
                            LabeledContent("Bundle ID", value: info.bundleID).textSelection(.enabled)
                            if let version = info.version { LabeledContent("Версия", value: version) }
                            if let build = info.build { LabeledContent("Сборка", value: build) }
                            if let minimum = info.minimumOS { LabeledContent("Минимальная iOS", value: minimum) }
                            LabeledContent("Добавлено") { Text(job.createdAt, style: .date) }
                        }
                        Section {
                            Text(info.sha256).font(.footnote.monospaced()).textSelection(.enabled)
                                .accessibilityLabel(Text(verbatim: info.sha256))
                                .accessibilityIdentifier("library.sha256")
                            Button { UIPasteboard.general.string = info.sha256 } label: { Label("Скопировать SHA-256", systemImage: "doc.on.doc") }
                        } header: { Text("Контрольная сумма") } footer: {
                            Text("Сравните SHA-256 со значением разработчика. Проверка структуры IPA не подтверждает подлинность подписи.")
                        }
                    }
                    if !job.inProgress {
                        Button("Убрать из медиатеки", role: .destructive) { confirming = true }
                    }
                }
                .alert("Удалить локальную копию?", isPresented: $confirming) {
                    Button("Удалить", role: .destructive) { dismiss(); transfers.remove(job) }
                    Button("Отмена", role: .cancel) {}
                } message: { Text("Оригинальный файл не изменится.") }
            } else {
                ContentUnavailableView("Файл недоступен", systemImage: "doc.questionmark")
            }
        }.navigationTitle("Сведения об IPA").navigationBarTitleDisplayMode(.inline)
    }
}
