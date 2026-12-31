import UIKit
import ImageIO

// Owned by CallKit, attached only to the originating scene.
final class EmMiniWindow: UIView {
    typealias Canvas = (UIView?, String) -> Bool
    typealias Emit = (String) -> Void
    private static var current: EmMiniWindow?
    private var video: UIView?
    private var icon: UIView = UILabel()
    private let clock = UILabel()
    private let details = UIStackView()
    private let status = UILabel()
    private let mic = UIImageView()
    private let camera = UIImageView()
    private var videoOn: UIImage?
    private var videoOff: UIImage?
    private var timer: Timer?
    private var surface = ""
    private var sequence = 0
    private var uid = 0
    private var started = 0.0
    private var hint = ""
    private var draggable = true
    private var snap = true
    private var startOrigin = CGPoint.zero
    private var canvas: Canvas?
    private var emit: Emit?

    private static func send(_ type: String, _ id: String, _ seq: Int, _ emit: Emit, _ point: CGPoint = .zero) {
        let dict: [String: Any] = ["surface": id, "seq": seq, "type": type, "x": point.x, "y": point.y]
        if let data = try? JSONSerialization.data(withJSONObject: dict), let raw = String(data: data, encoding: .utf8) {
            emit(raw)
        }
    }

    static func command(_ host: UIViewController?, _ raw: String, _ canvas: @escaping Canvas, _ emit: @escaping Emit) {
        guard let data = try? JSONSerialization.jsonObject(with: Data(raw.utf8)) as? [String: Any],
              let id = data["surface"] as? String, let op = data["op"] as? String,
              let seq = data["seq"] as? Int else { return }
        if op == "prepare" {
            guard current == nil, let window = host?.viewIfLoaded?.window,
                  window.windowScene?.activationState == .foregroundActive else {
                send("failed", id, seq, emit)
                return
            }
            let card = EmMiniWindow()
            current = card
            card.surface = id
            card.sequence = seq
            card.canvas = canvas
            card.emit = emit
            card.attach(window, data)
            send("ready", id, seq, emit)
            return
        }
        guard let card = current, card.surface == id, seq > card.sequence else { return }
        card.sequence = seq
        switch op {
        case "close": reset()
        case "release": send(card.bind(0) ? "released" : "release-failed", id, seq, emit)
        case "update": card.update(data)
        default: break
        }
    }

    static func reset() {
        guard let card = current else { return }
        current = nil
        card.timer?.invalidate()
        NotificationCenter.default.removeObserver(card)
        // Retry synchronously so an old close cannot detach a successor's canvas.
        if !card.bind(0) && !card.bind(0) { NSLog("[EmMiniWindow] Canvas detach failed on close") }
        card.removeFromSuperview()
        card.canvas = nil
        card.emit = nil
    }

    private func attach(_ host: UIWindow, _ data: [String: Any]) {
        let isVideo = data["video"] as? Bool == true
        frame.size = isVideo ? CGSize(width: 100, height: 140) : CGSize(width: 84, height: 88)
        layer.cornerRadius = 16
        clipsToBounds = true
        isAccessibilityElement = true
        accessibilityTraits = .button
        clock.frame = CGRect(x: 0, y: bounds.height - 23, width: bounds.width, height: 23)
        clock.textAlignment = .center
        clock.font = .monospacedDigitSystemFont(ofSize: 12, weight: .medium)
        clock.adjustsFontSizeToFitWidth = true
        clock.textColor = .white
        clock.backgroundColor = UIColor.black.withAlphaComponent(0.52)
        addSubview(clock)
        let icons = data["miniIcons"] as? [String: String]
        func image(_ key: String) -> UIImage? {
            guard let value = icons?[key], let bytes = Data(base64Encoded: value) else { return nil }
            return UIImage(data: bytes)
        }
        func customImage() -> UIImage? {
            guard let value = data["customIcon"] as? String, let bytes = Data(base64Encoded: value),
                  let source = CGImageSourceCreateWithData(bytes as CFData, nil) else { return nil }
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceThumbnailMaxPixelSize: 40 * UIScreen.main.scale
            ]
            guard let thumbnail = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
            return UIImage(cgImage: thumbnail)
        }
        let custom = customImage()
        if isVideo && custom == nil {
            icon.frame = bounds
            (icon as? UILabel)?.font = .systemFont(ofSize: 26)
            (icon as? UILabel)?.textAlignment = .center
        } else {
            let badge = UIImageView(image: custom ?? image("voice"))
            badge.contentMode = .scaleAspectFit
            badge.frame = CGRect(x: bounds.midX - 20, y: isVideo ? bounds.midY - 20 : 18, width: 40, height: 40)
            icon = badge
        }
        insertSubview(icon, belowSubview: clock)
        mic.image = image("microphone-off")
        videoOn = image("video")
        videoOff = image("video-off")
        details.backgroundColor = UIColor(red: 20/255, green: 25/255, blue: 36/255, alpha: 0.68)
        details.layer.cornerRadius = 6
        details.isUserInteractionEnabled = false
        status.font = .systemFont(ofSize: 11)
        status.textColor = .white
        status.textAlignment = .center
        details.addArrangedSubview(status)
        for item in [mic, camera] {
            item.contentMode = .scaleAspectFit
            details.addArrangedSubview(item)
            let width = item.widthAnchor.constraint(equalToConstant: 15)
            width.priority = .defaultHigh
            width.isActive = true
        }
        addSubview(details)
        let pan = UIPanGestureRecognizer(target: self, action: #selector(dragCard(_:)))
        let tap = UITapGestureRecognizer(target: self, action: #selector(restore))
        tap.require(toFail: pan)
        addGestureRecognizer(pan)
        addGestureRecognizer(tap)
        host.addSubview(self)
        let pos = data["position"] as? [String: NSNumber]
        let x = data["left"] as? Bool == true ? 0 : host.bounds.width
        clamp(CGPoint(x: pos?["x"].map { CGFloat(truncating: $0) } ?? x,
                      y: pos?["y"].map { CGFloat(truncating: $0) } ?? (host.safeAreaInsets.top + 32)))
        update(data)
        let center = NotificationCenter.default
        for name in [UIScene.didDisconnectNotification, UIScene.didEnterBackgroundNotification] {
            center.addObserver(self, selector: #selector(sceneChanged(_:)), name: name, object: host.windowScene)
        }
        let timer = Timer(timeInterval: 0.5, repeats: true) { [weak self] _ in self?.tick() }
        self.timer = timer
        RunLoop.main.add(timer, forMode: .common)
    }

    private func clamp(_ point: CGPoint, edge: Bool = false) {
        guard let host = window else { return }
        let safe = host.bounds.inset(by: host.safeAreaInsets)
        let left = safe.minX + 12
        let right = max(left, safe.maxX - bounds.width - 12)
        let x = edge ? (point.x < (left + right) / 2 ? left : right) : point.x
        frame.origin = CGPoint(x: min(right, max(left, x)),
                               y: max(safe.minY + 8, min(safe.maxY - bounds.height - 56, point.y)))
    }

    @objc private func dragCard(_ pan: UIPanGestureRecognizer) {
        guard draggable else { return }
        if pan.state == .began { startOrigin = frame.origin }
        let delta = pan.translation(in: window)
        let done = pan.state == .ended || pan.state == .cancelled
        clamp(CGPoint(x: startOrigin.x + delta.x, y: startOrigin.y + delta.y), edge: done && snap)
        if done, let emit = emit { Self.send("move", surface, sequence, emit, frame.origin) }
    }

    @objc private func restore() {
        if let emit = emit { Self.send("restore", surface, sequence, emit) }
    }

    override func accessibilityActivate() -> Bool { restore(); return true }

    @objc private func sceneChanged(_ notification: Notification) {
        lost(notification.name == UIScene.didEnterBackgroundNotification ? "suspended" : "detached")
    }

    private func lost(_ reason: String = "detached") {
        guard Self.current === self, let emit = emit else { return }
        Self.reset()
        Self.send(reason, surface, sequence, emit)
    }

    private func tick() {
        guard let host = window else { lost(); return }
        if host.subviews.last !== self { host.bringSubviewToFront(self) }
        clamp(frame.origin)
        let elapsed = max(0, Int(Date().timeIntervalSince1970 - started))
        clock.text = hint.isEmpty ? String(format: "%02d:%02d", elapsed / 60, elapsed % 60) : hint
    }

    private func bind(_ next: Int) -> Bool {
        if uid == next { video?.isHidden = false; return true }
        if uid > 0 && canvas?(nil, String(uid)) != true { return false }
        uid = 0
        video?.removeFromSuperview()
        video = nil
        if next > 0 {
            // Never leave the previous participant's pixels in the new stream.
            let target = UIView(frame: bounds)
            target.isUserInteractionEnabled = false
            target.backgroundColor = .clear
            insertSubview(target, aboveSubview: icon)
            guard canvas?(target, String(next)) == true else {
                target.removeFromSuperview()
                return false
            }
            video = target
            uid = next
        }
        return true
    }

    private func update(_ data: [String: Any]) {
        draggable = data["draggable"] as? Bool ?? true
        snap = data["snap"] as? Bool ?? true
        accessibilityLabel = data["restore"] as? String
        let color = UInt32((data["background"] as? String ?? "").dropFirst(), radix: 16) ?? 0x202634
        backgroundColor = UIColor(red: CGFloat(color >> 16 & 255) / 255, green: CGFloat(color >> 8 & 255) / 255,
                                  blue: CGFloat(color & 255) / 255, alpha: 1)
        (icon as? UILabel)?.textColor = data["light"] as? Bool == true ? .darkGray : .white
        (icon as? UILabel)?.text = data["icon"] as? String
        let count = data["status"] as? String ?? ""
        status.text = count.isEmpty ? nil : " " + count + " "
        status.isHidden = count.isEmpty
        mic.isHidden = data["muted"] as? Bool != true
        camera.isHidden = data["video"] as? Bool != true
        camera.image = data["cameraOff"] as? Bool == true ? videoOff : videoOn
        let width = (count.isEmpty ? 0 : ceil(status.intrinsicContentSize.width)) +
            CGFloat((mic.isHidden ? 0 : 15) + (camera.isHidden ? 0 : 15))
        details.isHidden = width == 0
        details.frame = CGRect(x: bounds.width - 4 - width, y: 3, width: width, height: 15)
        started = (data["startedAt"] as? Double ?? 0) / 1000
        hint = data["hint"] as? String ?? ""
        tick()
        if !bind(data["uid"] as? Int ?? 0), let emit = emit {
            video?.isHidden = true
            Self.send("video-error", surface, sequence, emit)
        }
    }
}
