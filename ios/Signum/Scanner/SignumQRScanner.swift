import AVFoundation
import PhotosUI
import SwiftUI
import Vision
import VisionKit

struct SignumQRScanner: View {
    let onCode: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.verticalSizeClass) private var heightClass
    @State private var camera: Camera = .checking
    @State private var picking = false
    @State private var photo: PhotosPickerItem?
    @State private var photoError: String?
    @State private var finished = false
    @State private var visible = false

    private enum Camera {
        case checking
        case ready(DataScannerViewController)
        case unavailable(String, retry: Bool = false)
    }

    private enum Source: Equatable {
        case paused, camera, photo(PhotosPickerItem)
    }

    private var source: Source {
        guard visible, scenePhase == .active, !finished, !picking else { return .paused }
        if let photo { return .photo(photo) }
        return .camera
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    cameraContent
                    Button {
                        photoError = nil
                        picking = true
                    } label: {
                        Label("Выбрать изображение", systemImage: "photo.on.rectangle")
                            .frame(maxWidth: .infinity)
                    }
                    .buttonStyle(.bordered)
                    .controlSize(.large)
                    .disabled(photo != nil || picking || finished)
                    .accessibilityHint("Найти QR-код на снимке экрана или фотографии")

                    if let photoError {
                        Label(photoError, systemImage: "exclamationmark.circle")
                            .font(.callout)
                            .accessibilityElement(children: .combine)
                    }
                }
                .frame(maxWidth: 520)
                .padding(16)
            }
            .background(Color(uiColor: .systemGroupedBackground))
            .navigationTitle("Сканер QR-кода")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Закрыть") {
                        finished = true
                        stopCamera()
                        dismiss()
                    }
                }
            }
            .photosPicker(isPresented: $picking, selection: $photo, matching: .images, preferredItemEncoding: .current)
        }
        .onAppear { visible = true }
        .onDisappear {
            visible = false
            stopCamera()
        }
        .task(id: source) { [source] in
            guard !Task.isCancelled, source == self.source else { return }
            stopCamera()
            switch source {
            case .paused: break
            case .camera: await prepareCamera()
            case .photo(let item): await readPhoto(item)
            }
        }
    }

    @ViewBuilder private var cameraContent: some View {
        switch camera {
        case .checking:
            ProgressView(photo == nil ? "Подготовка камеры…" : "Поиск QR-кода…")
                .frame(maxWidth: .infinity).padding(.vertical, 48)
        case .ready(let scanner):
            Color.black
                .aspectRatio(heightClass == .compact ? 2 : 1, contentMode: .fit)
                .overlay {
                    QRViewfinder(scanner: scanner) { text in
                        guard source == .camera else { return }
                        deliver(text)
                    } onFailure: {
                        cameraFailed()
                    }
                    .task {
                        guard !Task.isCancelled, source == .camera, scanner.delegate != nil else { return }
                        do { try scanner.startScanning() }
                        catch { cameraFailed() }
                    }
                    .onDisappear { scanner.stopScanning() }
                    .id(ObjectIdentifier(scanner))
                }
                .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
                .accessibilityHidden(true)
            Text("Наведите камеру на QR-код. Он распознается автоматически.")
                .font(.callout)
        case .unavailable(let message, let retry):
            VStack(alignment: .leading, spacing: 12) {
                Image(systemName: "qrcode.viewfinder")
                    .font(.largeTitle).foregroundStyle(.tint).accessibilityHidden(true)
                Text("Камера недоступна").font(.headline)
                Text(message)
                if retry {
                    Button("Повторить попытку") { configureCamera() }
                        .buttonStyle(.bordered)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(16)
            .background(Color(uiColor: .secondarySystemGroupedBackground), in: RoundedRectangle(cornerRadius: 12))
        }
    }

    private func prepareCamera() async {
        guard DataScannerViewController.isSupported,
              AVCaptureDevice.default(.builtInWideAngleCamera, for: .video, position: .back) != nil else {
            camera = .unavailable("На этом устройстве выберите изображение с QR-кодом, например снимок экрана.")
            return
        }
        if AVCaptureDevice.authorizationStatus(for: .video) == .notDetermined {
            _ = await AVCaptureDevice.requestAccess(for: .video)
        }
        guard !Task.isCancelled, source == .camera else { return }
        configureCamera()
    }

    private func configureCamera() {
        switch AVCaptureDevice.authorizationStatus(for: .video) {
        case .authorized:
            guard DataScannerViewController.isAvailable else { return cameraFailed() }
            camera = .ready(DataScannerViewController(
                recognizedDataTypes: [.barcode(symbologies: [.qr])],
                qualityLevel: .balanced,
                recognizesMultipleItems: false,
                isHighFrameRateTrackingEnabled: false,
                isGuidanceEnabled: false,
                isHighlightingEnabled: true
            ))
        case .denied:
            camera = .unavailable("Разрешите Signum доступ к камере в настройках устройства или выберите изображение с QR-кодом.")
        case .restricted:
            camera = .unavailable("На устройстве ограничен доступ к камере. Выберите изображение с QR-кодом.")
        default:
            cameraFailed()
        }
    }

    private func cameraFailed() {
        stopCamera()
        camera = .unavailable("Не удалось запустить камеру. Повторите попытку или выберите изображение с QR-кодом.", retry: true)
    }

    private func stopCamera() {
        if case .ready(let scanner) = camera {
            scanner.delegate = nil
            scanner.stopScanning()
        }
        camera = .checking
    }

    private func readPhoto(_ item: PhotosPickerItem) async {
        let result: QRPhoto
        do { result = try await item.loadTransferable(type: QRPhoto.self) ?? .unreadable }
        catch { result = .unreadable }
        guard !Task.isCancelled, source == .photo(item) else { return }
        photo = nil
        switch result {
        case .code(let text):
            deliver(text)
            return
        case .notFound: photoError = "QR-код не найден. Выберите снимок, где код виден целиком."
        case .tooLarge: photoError = "Изображение слишком большое. Обрежьте его вокруг QR-кода и выберите снова."
        case .unreadable: photoError = "Не удалось прочитать изображение. Выберите другой снимок."
        }
        UIAccessibility.post(notification: .announcement, argument: photoError)
    }

    private func deliver(_ text: String) {
        guard !finished, !text.isEmpty else { return }
        finished = true
        stopCamera()
        onCode(text)
    }
}

private struct QRViewfinder: UIViewControllerRepresentable {
    let scanner: DataScannerViewController
    let onCode: (String) -> Void
    let onFailure: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(onCode: onCode, onFailure: onFailure) }

    func makeUIViewController(context: Context) -> DataScannerViewController {
        scanner.delegate = context.coordinator
        return scanner
    }

    func updateUIViewController(_ controller: DataScannerViewController, context: Context) {}

    @MainActor final class Coordinator: NSObject, DataScannerViewControllerDelegate {
        let onCode: (String) -> Void
        let onFailure: () -> Void

        init(onCode: @escaping (String) -> Void, onFailure: @escaping () -> Void) {
            self.onCode = onCode
            self.onFailure = onFailure
        }

        func dataScanner(_ scanner: DataScannerViewController, didAdd addedItems: [RecognizedItem], allItems: [RecognizedItem]) {
            recognize(addedItems)
        }

        func dataScanner(_ scanner: DataScannerViewController, didUpdate updatedItems: [RecognizedItem], allItems: [RecognizedItem]) {
            recognize(updatedItems)
        }

        private func recognize(_ items: [RecognizedItem]) {
            for case .barcode(let barcode) in items {
                if let text = barcode.payloadStringValue, !text.isEmpty { return onCode(text) }
            }
        }

        func dataScanner(_ scanner: DataScannerViewController, becameUnavailableWithError error: DataScannerViewController.ScanningUnavailable) {
            onFailure()
        }
    }
}
