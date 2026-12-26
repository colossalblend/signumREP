import StoreKit
import SwiftUI

/// Show Apple's product sheet for the current storefront. Only Apple can approve a purchase or install.
struct AppStoreProductButton<Label: View>: View {
    let url: URL
    @ViewBuilder let label: () -> Label
    @Environment(\.openURL) private var openURL
    @State private var pending: SKStoreProductViewController?
    @State private var page: ProductPage?
    @State private var unavailable = false

    private struct ProductPage: Identifiable {
        let id = UUID()
        let controller: SKStoreProductViewController
    }

    var body: some View {
        Button(action: present) {
            if pending != nil {
                HStack {
                    ProgressView()
                    Text("Открываем App Store…").font(.subheadline)
                    Spacer(minLength: 4)
                    Image(systemName: "xmark.circle.fill").foregroundStyle(.secondary)
                }.accessibilityLabel("Отменить открытие App Store")
            } else {
                label()
            }
        }
        .fullScreenCover(item: $page) { item in
            AppleProductSheet(controller: item.controller) { page = nil }
                .ignoresSafeArea()
        }
        .alert("Карточка недоступна", isPresented: $unavailable) {
            Button("Открыть в App Store") { openURL(url) }
            Button("Отмена", role: .cancel) {}
        } message: {
            Text("Попробуйте перейти по официальной ссылке. Доступность приложения зависит от региона вашей учётной записи.")
        }
        .onDisappear { pending = nil }
    }

    private func present() {
        if pending != nil { pending = nil; return }
        let component = url.lastPathComponent
        guard url.scheme == "https", url.host == "apps.apple.com", component.hasPrefix("id"),
              let id = Int64(component.dropFirst(2)), id > 0 else { return }
        let controller = SKStoreProductViewController()
        pending = controller
        controller.loadProduct(withParameters: [SKStoreProductParameterITunesItemIdentifier: NSNumber(value: id)]) { [weak controller] loaded, _ in
            Task { @MainActor in
                guard let controller, pending === controller else { return }
                pending = nil
                if loaded { page = ProductPage(controller: controller) }
                else { unavailable = true }
            }
        }
    }
}

private struct AppleProductSheet: UIViewControllerRepresentable {
    let controller: SKStoreProductViewController
    let close: () -> Void

    func makeCoordinator() -> Coordinator { Coordinator(close) }

    func makeUIViewController(context: Context) -> SKStoreProductViewController {
        controller.delegate = context.coordinator
        return controller
    }

    func updateUIViewController(_ controller: SKStoreProductViewController, context: Context) {}

    @MainActor final class Coordinator: NSObject, SKStoreProductViewControllerDelegate {
        let close: () -> Void
        init(_ close: @escaping () -> Void) { self.close = close }
        nonisolated func productViewControllerDidFinish(_ viewController: SKStoreProductViewController) {
            Task { @MainActor in self.close() }
        }
    }
}
