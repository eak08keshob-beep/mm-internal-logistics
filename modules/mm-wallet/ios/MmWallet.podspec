Pod::Spec.new do |s|
  s.name           = 'MmWallet'
  s.version        = '1.0.0'
  s.summary        = 'Adds Apple Wallet passes from the MM Logistics app'
  s.description    = 'Presents PKAddPassesViewController and reports whether the pass was added.'
  s.author         = 'MM Logistics'
  s.homepage       = 'https://www.mminternallogistics.com'
  s.license        = { :type => 'UNLICENSED' }
  s.platforms      = { :ios => '15.1' }
  s.source         = { :git => '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'
  s.frameworks = 'PassKit'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = '**/*.{h,m,mm,swift}'
end
