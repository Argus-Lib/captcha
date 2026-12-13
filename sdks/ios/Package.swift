// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "ArgusCaptcha",
    platforms: [.iOS(.v15)],
    products: [
        .library(name: "ArgusCaptcha", targets: ["ArgusCaptcha"]),
    ],
    targets: [
        .target(name: "ArgusCaptcha"),
    ]
)
