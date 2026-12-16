cask "forge" do
  version "2.0.0"
  sha256 "1826db56fcce892836b9024548bf0364bad07a6d73fb389b511d29916b925649"

  url "https://github.com/jordanpapaleo/forge/releases/download/v#{version}/Forge_#{version}_aarch64.dmg"
  name "Forge"
  desc "Desktop coding-agent workspace"
  homepage "https://github.com/jordanpapaleo/forge"

  depends_on macos: :big_sur
  app "Forge.app"
end
