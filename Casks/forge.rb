cask "forge" do
  version "0.1.0"
  sha256 "18d136f9e74fb6544981b475c33e67842c896a35fc8cc019165237072ce3ebc8"

  url "https://github.com/jordanpapaleo/forge/releases/download/v#{version}/Forge_aarch64.dmg"
  name "Forge"
  desc "Desktop coding-agent workspace"
  homepage "https://github.com/jordanpapaleo/forge"

  depends_on macos: :big_sur
  app "Forge.app"
end
