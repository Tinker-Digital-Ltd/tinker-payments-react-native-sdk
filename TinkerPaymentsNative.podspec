require 'json'

package = JSON.parse(File.read(File.join(__dir__, 'package.json')))

Pod::Spec.new do |s|
  s.name = 'TinkerPaymentsNative'
  s.version = package['version']
  s.summary = package['description']
  s.homepage = package['homepage']
  s.license = { :type => 'MIT', :file => 'LICENSE' }
  s.author = package['author']
  s.platforms = { :ios => '15.0' }
  s.source = { :git => 'https://github.com/Tinker-Digital-Ltd/tinker-payments-react-native-sdk.git', :tag => s.version.to_s }
  s.swift_version = '5.9'
  s.source_files = 'ios/**/*.{h,m,swift}'
  install_modules_dependencies(s)
  spm_dependency(s,
    url: 'https://github.com/Tinker-Digital-Ltd/tinker-payments-ios-sdk.git',
    requirement: { kind: 'upToNextMajorVersion', minimumVersion: '0.2.0' },
    products: ['TinkerPayments']
  )
end
