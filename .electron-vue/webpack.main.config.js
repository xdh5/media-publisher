'use strict'

const path = require('path')
const { dependencies } = require('../package.json')
let mainConfig = {
  infrastructureLogging: {
    level: 'warn'
  },
  entry: {
    main: path.join(__dirname, '../src/main/index.js')
  },
  externals: [
    ...Object.keys(dependencies || {}),
    'electron'
  ],
  module: {
    rules: [
      {
        test: /\.js$/,
        loader: 'esbuild-loader',
        options: { target: 'es2022' }
      },
      {
        test: /\.node$/,
        use: 'node-loader'
      }
    ]
  },
  node: {
    __dirname: process.env.NODE_ENV !== 'production',
    __filename: process.env.NODE_ENV !== 'production'
  },
  output: {
    filename: '[name].js',
    libraryTarget: 'commonjs2',
    path: path.join(__dirname, '../dist/electron')
  },
  resolve: {
    extensions: ['.js', '.json', '.node']
  },
  target: 'electron-main',
}

module.exports = mainConfig
