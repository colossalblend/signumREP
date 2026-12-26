import SwiftUI
import UniformTypeIdentifiers

struct SignumImportView: View {
    @EnvironmentObject private var transfers: TransferStore
    @Environment(\.openURL) private var openURL
    @State private var scanner = false
    @State private var picking = false
    @State private var draft = ""
    @State private var review: LinkReview?
    @State private var notice: String?
    @State private var loadingManifest = false
    @State private var manifestTask: Task<Void, Never>?
    @FocusState private var focused: Bool
    let showLibrary: () -> Void

    private struct LinkReview: Identifiable {
        let id = UUID()
        let url: URL
        let manifest: DistributionManifest?
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    Button { picking = true } label: {
                        HStack(spacing: 16) {
                            Image(systemName: "doc.badge.plus")
                                .font(.system(size: 28, weight: .medium)).foregroundStyle(.white)
                                .frame(width: 56, height: 60)
                                .background(LinearGradient(colors: [Color(red: 0.38, green: 0.51, blue: 1), .indigo], startPoint: .topLeading, endPoint: .bottomTrailing),
                                            in: RoundedRectangle(cornerRadius: 17, style: .continuous))
                            VStack(alignment: .leading, spacing: 5) {
                                Text("Выбрать IPA").font(.headline).foregroundStyle(.primary)
                                Text("Из приложения «Файлы» или iCloud Drive").font(.subheadline).foregroundStyle(.secondary)
                            }
                            Spacer(minLength: 0)
                            Image(systemName: "chevron.right").font(.footnote.weight(.semibold)).foregroundStyle(.tertiary)
                        }
                        .padding(.vertical, 10).contentShape(Rectangle())
                    }
                    .buttonStyle(.plain)
                    .accessibilityIdentifier("import.files")
                    Button { focused = false; scanner = true } label: {
                        Label("Сканировать QR-код", systemImage: "qrcode.viewfinder")
                    }.accessibilityIdentifier("import.scan")
                } footer: {
                    Text("В Signum на компьютере выберите передачу по QR-коду. Подключите оба устройства к одной сети Wi-Fi.")
                }

                Section {
                    HStack {
                        Image(systemName: "link").foregroundStyle(.secondary)
                        TextField("https://…", text: $draft, axis: .vertical)
                            .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                            .focused($focused).lineLimit(1...4)
                            .submitLabel(.go).onSubmit { resolve(draft) }
                            .accessibilityLabel("Ссылка для добавления")
                            .accessibilityIdentifier("import.link")
                        if !draft.isEmpty {
                            Button { draft = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary) }
                                .buttonStyle(.borderless).accessibilityLabel("Очистить ссылку")
                        }
                    }.disabled(loadingManifest)
                    if loadingManifest {
                        HStack {
                            ProgressView().accessibilityLabel("Проверяем манифест")
                            Text("Проверяем манифест…").font(.subheadline)
                            Spacer()
                            Button("Отмена", role: .cancel) { cancelManifest() }
                        }
                    } else {
                        Button { resolve(draft) } label: {
                            Label("Продолжить", systemImage: "arrow.right.circle.fill")
                        }.disabled(draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty)
                            .accessibilityIdentifier("import.resolve")
                    }
                } header: { Text("По ссылке") } footer: {
                    Text("Поддерживаются HTTPS-ссылки на IPA, App Store, TestFlight и манифесты приложений вашей организации.")
                }

                Section {
                    NavigationLink { InstallationGuide() } label: {
                        Label("Как установить приложение", systemImage: "questionmark.circle")
                    }
                    Button(action: showLibrary) { Label("Медиатека IPA", systemImage: "square.stack.3d.up") }
                }
            }
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle("Добавить")
            .fileImporter(isPresented: $picking, allowedContentTypes: [UTType(filenameExtension: "ipa") ?? .data],
                          allowsMultipleSelection: true) { result in
                switch result {
                case .success(let urls):
                    guard !urls.isEmpty, urls.count <= 12, urls.allSatisfy({ $0.isFileURL && $0.pathExtension.lowercased() == "ipa" }) else {
                        notice = "Выберите до 12 файлов с расширением .ipa."
                        return
                    }
                    for url in urls { transfers.importFile(url) }
                    showLibrary()
                case .failure(let error):
                    if (error as NSError).code != NSUserCancelledError { notice = "Не удалось получить доступ к файлу. Выберите его заново." }
                }
            }
            .sheet(isPresented: $scanner, onDismiss: {
                if let code = scannedLink {
                    scannedLink = nil
                    resolve(code)
                }
            }) {
                SignumQRScanner { code in
                    scanner = false
                    // Queue presentation until the scanner's sheet has closed.
                    scannedLink = code
                }
            }
            .sheet(item: $review) { item in
                LinkReviewSheet(url: item.url, manifest: item.manifest) {
                    review = nil
                    draft = ""
                    if let manifest = item.manifest {
                        openURL(manifest.installURL) { accepted in
                            if !accepted { notice = "iOS не открыла запрос установки. Используйте официальный портал вашей организации в Safari или обратитесь к администратору." }
                        }
                    } else {
                        transfers.download(item.url)
                        showLibrary()
                    }
                }
            }
            .alert("Не удалось продолжить", isPresented: Binding(get: { notice != nil }, set: { if !$0 { notice = nil } })) {
                Button("Понятно", role: .cancel) {}
            } message: { Text(notice ?? "") }
            .onDisappear { cancelManifest() }
        }
    }

    @State private var scannedLink: String?

    private func cancelManifest() {
        manifestTask?.cancel()
        manifestTask = nil
        loadingManifest = false
    }

    private func resolve(_ text: String) {
        focused = false
        guard !loadingManifest else { return }
        do {
            switch try SignumLink.parse(text.trimmingCharacters(in: .whitespacesAndNewlines)) {
            case .download(let url):
                review = LinkReview(url: url, manifest: nil)
            case .store(let url), .testFlight(let url):
                openURL(url) { accepted in
                    if !accepted { notice = "Не удалось открыть ссылку Apple. Проверьте доступность магазина и TestFlight." }
                }
            case .manifest(let url):
                loadingManifest = true
                manifestTask = Task {
                    do {
                        let manifest = try await DistributionManifest.load(url)
                        guard !Task.isCancelled else { return }
                        review = LinkReview(url: url, manifest: manifest)
                    } catch {
                        guard !Task.isCancelled else { return }
                        notice = "Манифест недоступен или имеет неверный формат. Проверьте ссылку и подключение к сети."
                    }
                    loadingManifest = false
                }
            }
        } catch { notice = "Вставьте прямую ссылку HTTPS на IPA или манифест, ссылку Apple либо QR-код Signum Desktop." }
    }
}

private struct LinkReviewSheet: View {
    @Environment(\.dismiss) private var dismiss
    let url: URL
    let manifest: DistributionManifest?
    let proceed: () -> Void

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    let host = url.host ?? "—"
                    LabeledContent("Источник", value: host)
                        .accessibilityElement(children: .ignore)
                        .accessibilityLabel(Text(verbatim: "Источник: \(host)"))
                        .accessibilityIdentifier("import.source")
                    if let manifest {
                        LabeledContent("Название", value: manifest.title)
                        LabeledContent("Версия", value: manifest.version)
                        LabeledContent("Bundle ID", value: manifest.bundleID)
                        LabeledContent("Сервер IPA", value: manifest.assetURL.host ?? "—")
                    } else if url.pathExtension.lowercased() == "ipa" {
                        LabeledContent("Файл", value: url.lastPathComponent)
                    }
                } footer: {
                    if manifest != nil {
                        Text("Продолжайте только для приложений своей организации. iOS сама проверит подпись и разрешение на установку. Сведения выше получены от сервера.")
                    } else if url.scheme?.lowercased() == "http" {
                        Text("Передача без шифрования. Используйте только свою сеть Wi-Fi и QR-код с доверенного компьютера. Не закрывайте окно передачи до конца загрузки.")
                    } else {
                        Text("Signum сохранит копию и проверит структуру IPA. Установка автоматически не начнётся.")
                    }
                }
                Section {
                    Button(action: proceed) {
                        Label(manifest == nil ? "Скачать в медиатеку" : "Запросить установку в iOS",
                              systemImage: manifest == nil ? "arrow.down.circle.fill" : "iphone.and.arrow.forward")
                    }.accessibilityIdentifier("import.confirm")
                }
            }
            .navigationTitle(manifest == nil ? "Загрузка IPA" : "Корпоративное приложение")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Отмена") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }
}
