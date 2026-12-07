import ExpoModulesCore
import PassKit

private final class AddPassDelegate: NSObject, PKAddPassesViewControllerDelegate {
  let onFinish: () -> Void

  init(onFinish: @escaping () -> Void) {
    self.onFinish = onFinish
  }

  func addPassesViewControllerDidFinish(_ controller: PKAddPassesViewController) {
    controller.dismiss(animated: true) { [onFinish] in onFinish() }
  }
}

public class MmWalletModule: Module {
  private var activeDelegate: AddPassDelegate?

  public func definition() -> ModuleDefinition {
    Name("MmWallet")

    Function("canAddPasses") { () -> Bool in
      PKAddPassesViewController.canAddPasses()
    }

    // Downloads a .pkpass and shows Apple's Add to Wallet sheet inside the app.
    // Resolves "added", "alreadyAdded", or "cancelled".
    AsyncFunction("addPassFromUrl") { (urlString: String, promise: Promise) in
      guard let url = URL(string: urlString) else {
        promise.reject("E_PASS_URL", "The pass link is not valid.")
        return
      }

      var request = URLRequest(url: url)
      request.cachePolicy = .reloadIgnoringLocalCacheData

      URLSession.shared.dataTask(with: request) { [weak self] data, response, error in
        DispatchQueue.main.async {
          if let error = error {
            promise.reject("E_PASS_DOWNLOAD", error.localizedDescription)
            return
          }
          if let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) {
            promise.reject("E_PASS_DOWNLOAD", "The pass could not be downloaded (\(http.statusCode)).")
            return
          }
          guard let data = data else {
            promise.reject("E_PASS_DOWNLOAD", "The pass was empty.")
            return
          }
          self?.present(passData: data, promise: promise)
        }
      }.resume()
    }
  }

  private func present(passData: Data, promise: Promise) {
    let pass: PKPass
    do {
      pass = try PKPass(data: passData)
    } catch {
      promise.reject("E_PASS_INVALID", "Apple Wallet could not read this pass.")
      return
    }

    let library = PKPassLibrary()
    if library.containsPass(pass) {
      promise.resolve("alreadyAdded")
      return
    }

    guard let controller = PKAddPassesViewController(pass: pass) else {
      promise.reject("E_PASS_UNAVAILABLE", "Apple Wallet is not available on this device.")
      return
    }
    guard let presenter = appContext?.utilities?.currentViewController() else {
      promise.reject("E_PASS_UNAVAILABLE", "The Add to Wallet screen could not be shown.")
      return
    }

    let delegate = AddPassDelegate { [weak self] in
      promise.resolve(library.containsPass(pass) ? "added" : "cancelled")
      self?.activeDelegate = nil
    }
    activeDelegate = delegate
    controller.delegate = delegate
    presenter.present(controller, animated: true)
  }
}
