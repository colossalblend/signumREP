import CoreTransferable
import Foundation
import ImageIO
import UniformTypeIdentifiers
import Vision

enum QRPhoto: Transferable {
    case code(String)
    case notFound
    case tooLarge
    case unreadable

    private static let reader = QRPhotoReader()

    static var transferRepresentation: some TransferRepresentation {
        FileRepresentation(importedContentType: .image) { file in
            // The picker owns this URL only for the duration of the import.
            try await reader.read(file.file)
        }
    }
}

private actor QRPhotoReader {
    func read(_ url: URL) throws -> QRPhoto {
        try Task.checkCancellation()
        return try autoreleasepool { try recognize(url) }
    }

    private func recognize(_ url: URL) throws -> QRPhoto {
        let size = try url.resourceValues(forKeys: [.fileSizeKey]).fileSize
        guard let size, size > 0 else { return .unreadable }
        guard size <= 32 * 1024 * 1024 else { return .tooLarge }

        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithURL(url as CFURL, options),
              CGImageSourceGetCount(source) > 0,
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any],
              let width = properties[kCGImagePropertyPixelWidth] as? Int,
              let height = properties[kCGImagePropertyPixelHeight] as? Int,
              width > 0, height > 0 else { return .unreadable }
        guard width <= 16_384, height <= 16_384, width * height <= 50_000_000 else { return .tooLarge }

        let thumbnail: [CFString: Any] = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceThumbnailMaxPixelSize: 2048,
            kCGImageSourceShouldCacheImmediately: true
        ]
        guard let image = CGImageSourceCreateThumbnailAtIndex(source, 0, thumbnail as CFDictionary) else {
            return .unreadable
        }
        try Task.checkCancellation()
        let request = VNDetectBarcodesRequest()
        request.symbologies = [.qr]
        try VNImageRequestHandler(cgImage: image, options: [:]).perform([request])
        for result in request.results ?? [] {
            if let text = result.payloadStringValue, !text.isEmpty { return .code(text) }
        }
        return .notFound
    }
}
