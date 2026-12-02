cask "forge" do
  version "0.3.0"
  sha256 "59efbd70a4c37b5ddc3a914004cad6d7f5da8a7af0f9a69b1a206fc9d25edc33"

  url "https://github.com/jordanpapaleo/forge/releases/download/v#{version}/Forge_aarch64.dmg"
  name "Forge"
  desc "Desktop coding-agent workspace"
  homepage "https://github.com/jordanpapaleo/forge"

  depends_on macos: :big_sur
  app "Forge.app"
end
