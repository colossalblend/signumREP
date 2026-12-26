import SwiftUI

struct SignumSettingsView: View {
    @AppStorage("signum.appearance") private var appearance = "system"
    @AppStorage("signum.accent") private var accent = SignumAccent.indigo.rawValue
    @EnvironmentObject private var transfers: TransferStore

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    HStack(spacing: 16) {
                        Image("LaunchMark").resizable().scaledToFit().frame(width: 50, height: 50)
                            .accessibilityHidden(true)
                        VStack(alignment: .leading, spacing: 4) {
                            Text("Signum").font(.title2.bold())
                            Text("Для iPhone и iPad").font(.subheadline).foregroundStyle(.secondary)
                        }
                    }.padding(.vertical, 8)
                }
                Section("Оформление") {
                    Picker(selection: $appearance) {
                        Text("Системная").tag("system")
                        Text("Светлая").tag("light")
                        Text("Тёмная").tag("dark")
                    } label: { Label("Тема", systemImage: "circle.lefthalf.filled") }
                    VStack(alignment: .leading, spacing: 6) {
                        Label("Цвет интерфейса", systemImage: "paintpalette")
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 44, maximum: 84))]) {
                            ForEach(SignumAccent.allCases) { item in
                                Button {
                                    accent = item.rawValue
                                } label: {
                                    Circle().fill(item.color.gradient).frame(width: 34, height: 34)
                                        .overlay {
                                            if accent == item.rawValue {
                                                Image(systemName: "checkmark").font(.body.bold())
                                                    .foregroundStyle(.white).shadow(color: .black.opacity(0.35), radius: 2)
                                            }
                                        }.frame(minWidth: 44, minHeight: 44).contentShape(Rectangle())
                                }
                                .buttonStyle(.plain).accessibilityLabel(item.title)
                                .accessibilityAddTraits(accent == item.rawValue ? .isSelected : [])
                            }
                        }
                    }.padding(.vertical, 5)
                }
                Section {
                    LabeledContent("Занято файлами IPA", value: storedBytes.formatted(.byteCount(style: .file)))
                    NavigationLink { InstallationGuide() } label: {
                        Label("Способы установки", systemImage: "iphone.and.arrow.forward")
                    }
                    .accessibilityIdentifier("settings.guide")
                    NavigationLink { SignumPrivacy() } label: {
                        Label("Данные и разрешения", systemImage: "hand.raised")
                    }
                } header: { Text("О приложении") } footer: {
                    Text("Signum \(Bundle.main.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "") · iOS \(UIDevice.current.systemVersion)")
                }
            }.navigationTitle("Настройки")
        }
    }

    private var storedBytes: Int64 {
        transfers.jobs.reduce(0) { $0 + ($1.metadata?.fileSize ?? 0) }
    }
}

struct InstallationGuide: View {
    var body: some View {
        List {
            Section {
                Label("App Store и TestFlight", systemImage: "apple.logo").font(.headline)
                Text("Откройте карточку в каталоге или выберите «Поиск в App Store». Подтвердите установку в App Store или примите приглашение в TestFlight. Доступность зависит от региона и вашей учётной записи.")
            }
            Section {
                Label("IPA на компьютере", systemImage: "desktopcomputer").font(.headline)
                Text("1. В медиатеке откройте файл и нажмите «Передать или сохранить IPA». Отправьте копию на компьютер через AirDrop, iCloud Drive или другой доверенный канал.")
                Text("2. Подключите iPhone и подтвердите доверие к компьютеру. В Signum Desktop откройте «IPA-файл» и выберите переданную копию.")
                Text("3. Если приложение требует подписи, выберите доступный способ подписи в Signum Desktop. Убедитесь, что выбрано нужное устройство, и подтвердите установку.")
            } footer: {
                Text("Обычная версия iOS не разрешает приложениям самостоятельно устанавливать произвольный файл IPA. Для защищённых приложений App Store нужна действующая лицензия.")
            }
            Section {
                Label("Установка в организации", systemImage: "building.2").font(.headline)
                Text("Получите ссылку на манифест у администратора. Во вкладке «Добавить» проверьте адрес сервера и Bundle ID, затем передайте запрос в iOS. Потребуется действующая корпоративная подпись и разрешение организации.")
                if let url = URL(string: "https://support.apple.com/guide/deployment/distribute-proprietary-in-house-apps-depce7cefc4d/web") {
                    Link("Инструкция Apple", destination: url)
                }
            }
        }.navigationTitle("Способы установки").navigationBarTitleDisplayMode(.inline)
    }
}

private struct SignumPrivacy: View {
    var body: some View {
        List {
            Section("На устройстве") {
                Text("Копии приложений и история загрузок хранятся в Signum. Чтобы убрать копию, смахните строку в медиатеке влево и подтвердите удаление.")
                Text("Камера используется для чтения QR-кодов. Для выбора снимка достаточно доступа к одному изображению.")
            }
            Section("Сеть") {
                Text("Signum получает каталог и изображения с серверов AppBank и Apple. Поиск по каталогу выполняется на устройстве. Запрос из раздела App Store отправляется Apple. При загрузке файла устройство обращается к указанному серверу.")
                Text("Передача с компьютера по локальному QR-коду использует HTTP. Не отправляйте ссылку посторонним. Вводить пароль Apple ID в Signum для iOS не требуется.")
            }
            Section("Компоненты") {
                Text("ZIPFoundation · MIT").font(.headline)
                if let license = Bundle.main.url(forResource: "ZIPFoundation-LICENSE", withExtension: "txt"),
                   let text = try? String(contentsOf: license, encoding: .utf8) {
                    Text(text).font(.footnote).foregroundStyle(.secondary)
                }
            }
        }.navigationTitle("Данные и разрешения").navigationBarTitleDisplayMode(.inline)
    }
}
