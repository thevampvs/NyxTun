import Foundation
import NetworkExtension
import SwiftRs
import Tauri
import UIKit

struct StartVpnArgs: Decodable {
  let configPath: String
  let configJson: String
  let mixedPort: UInt16
  let clashPort: UInt16?
  let clashSecret: String?
  let splitMode: String
  let splitApps: [String]
}

struct SaveExportArgs: Decodable {
  let fileName: String
  let content: String
}

class VpnPlugin: Plugin {
  @objc public func startVpn(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(StartVpnArgs.self)
    NETunnelProviderManager.loadAllFromPreferences { managers, error in
      if let error = error {
        invoke.reject("NetworkExtension error: \(error.localizedDescription)")
        return
      }
      let manager = managers?.first ?? NETunnelProviderManager()
      let proto = NETunnelProviderProtocol()
      proto.providerBundleIdentifier = "com.nyxtun.client.PacketTunnel"
      proto.serverAddress = "NyxTun"
      proto.providerConfiguration = ["singboxConfig": args.configJson]
      manager.protocolConfiguration = proto
      manager.localizedDescription = "NyxTun VPN"
      manager.isEnabled = true

      manager.saveToPreferences { saveErr in
        if let saveErr = saveErr {
          invoke.reject("Apple NetworkExtension entitlement required: \(saveErr.localizedDescription)")
          return
        }
        manager.loadFromPreferences { loadErr in
          if let loadErr = loadErr {
            invoke.reject(loadErr.localizedDescription)
            return
          }
          do {
            try manager.connection.startVPNTunnel()
            invoke.resolve(["running": true])
          } catch {
            invoke.reject("Failed to start iOS tunnel: \(error.localizedDescription)")
          }
        }
      }
    }
  }

  @objc public func stopVpn(_ invoke: Invoke) {
    NETunnelProviderManager.loadAllFromPreferences { managers, _ in
      managers?.first?.connection.stopVPNTunnel()
      invoke.resolve()
    }
  }

  @objc public func isVpnRunning(_ invoke: Invoke) {
    NETunnelProviderManager.loadAllFromPreferences { managers, _ in
      let status = managers?.first?.connection.status
      let running = status == .connected || status == .connecting
      invoke.resolve(["running": running])
    }
  }

  @objc public func updateNotification(_ invoke: Invoke) {
    invoke.resolve()
  }

  @objc public func saveExportDocument(_ invoke: Invoke) throws {
    let args = try invoke.parseArgs(SaveExportArgs.self)
    let tmpUrl = FileManager.default.temporaryDirectory.appendingPathComponent(args.fileName)
    try args.content.write(to: tmpUrl, atomically: true, encoding: .utf8)
    DispatchQueue.main.async {
      guard let rootVC = UIApplication.shared.connectedScenes
        .compactMap({ $0 as? UIWindowScene })
        .flatMap({ $0.windows })
        .first(where: { $0.isKeyWindow })?.rootViewController
      else {
        invoke.resolve(["saved": false])
        return
      }
      let picker: UIDocumentPickerViewController
      if #available(iOS 14.0, *) {
        picker = UIDocumentPickerViewController(forExporting: [tmpUrl], asCopy: true)
      } else {
        picker = UIDocumentPickerViewController(url: tmpUrl, in: .exportToService)
      }
      rootVC.present(picker, animated: true) {
        invoke.resolve(["saved": true])
      }
    }
  }

  @objc public func listInstalledApps(_ invoke: Invoke) {
    let emptyApps: [String] = []
    invoke.resolve(["apps": emptyApps])
  }
}

@_cdecl("init_plugin_vpn")
public func initPlugin() -> Plugin {
  return VpnPlugin()
}
