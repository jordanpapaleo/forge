cask "forge" do
  version "0.3.1"
  sha256 "90a84534b6403afb495cc1f9d98c0154ff1f55752d8c6a29bb4f8c0ced14068b"

  url "https://github.com/jordanpapaleo/forge/releases/download/v#{version}/Forge_aarch64.dmg"
  name "Forge"
  desc "Desktop coding-agent workspace"
  homepage "https://github.com/jordanpapaleo/forge"

  depends_on macos: :big_sur
  app "Forge.app"
end
