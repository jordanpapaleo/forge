cask "forge" do
  version "0.2.0"
  sha256 "e79e7c15fefa8492cff3c8f1be0b315d1d9e1f8f0e8e9cff8b31c0480341c907"

  url "https://github.com/jordanpapaleo/forge/releases/download/v#{version}/Forge_aarch64.dmg"
  name "Forge"
  desc "Desktop coding-agent workspace"
  homepage "https://github.com/jordanpapaleo/forge"

  depends_on macos: :big_sur
  app "Forge.app"
end
