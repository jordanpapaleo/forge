cask "forge" do
  version "0.3.2"
  sha256 "1cd8fa5712533f5d595648e341d4afc24a1906b0c62fa2dd3d9fa382103ed40e"

  url "https://github.com/jordanpapaleo/forge/releases/download/v#{version}/Forge_aarch64.dmg"
  name "Forge"
  desc "Desktop coding-agent workspace"
  homepage "https://github.com/jordanpapaleo/forge"

  depends_on macos: :big_sur
  app "Forge.app"
end
