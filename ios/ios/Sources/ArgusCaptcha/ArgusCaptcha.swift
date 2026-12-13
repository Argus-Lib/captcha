import UIKit

/// Convenience facade to present the widget modally and receive a token.
public enum ArgusCaptcha {
    public static func present(
        from presenter: UIViewController,
        config: ArgusConfig,
        completion: @escaping (Result<ArgusToken, ArgusError>) -> Void
    ) {
        let vc = ArgusCaptchaViewController(config: config, completion: completion)
        vc.modalPresentationStyle = .formSheet
        presenter.present(vc, animated: true)
    }
}

final class ArgusCaptchaViewController: UIViewController {
    private let config: ArgusConfig
    private let completion: (Result<ArgusToken, ArgusError>) -> Void
    private let captchaView = ArgusCaptchaView()

    init(config: ArgusConfig, completion: @escaping (Result<ArgusToken, ArgusError>) -> Void) {
        self.config = config
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
    }

    required init?(coder: NSCoder) { fatalError() }

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        captchaView.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(captchaView)
        NSLayoutConstraint.activate([
            captchaView.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            captchaView.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            captchaView.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            captchaView.bottomAnchor.constraint(equalTo: view.safeAreaLayoutGuide.bottomAnchor),
        ])
        captchaView.onToken = { [weak self] token in
            self?.dismiss(animated: true) { self?.completion(.success(token)) }
        }
        captchaView.onError = { [weak self] err in
            self?.dismiss(animated: true) { self?.completion(.failure(err)) }
        }
        captchaView.load(config)
    }
}
