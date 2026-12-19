Pod::Spec.new do |s|
  s.name = 'MarketplaceHttp'
  s.version = '0.0.1'
  s.summary = 'Isolated marketplace HTTP transport with explicit cookie headers.'
  s.homepage = 'https://pappasoceancatch.com.au'
  s.authors = { 'My Small Business' => 'support@pappasoceancatch.com.au' }
  s.license = { :type => 'Proprietary', :text => 'Copyright My Small Business. All rights reserved.' }
  s.platforms = { :ios => '15.1' }
  s.source = { :git => 'https://github.com/truongnguyen/my-small-business.git' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '*.swift'
  s.swift_version = '5.9'
end
