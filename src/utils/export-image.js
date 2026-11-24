/**
 * SVG → PNG（#27）。
 *
 * 单独成文件而不是塞在 GraphView 里，是为了能在浏览器里脱离页面单独验证：
 * 它只依赖传进来的 <svg> 元素，不读 Vue 状态。
 */

import { downloadBlob } from './download.js'

/**
 * 把画布上的 <svg> 转成 PNG Blob。
 *
 * 为什么不能直接对 <svg> 截图：序列化出的字符串没有 xmlns 和尺寸，
 * 当图片加载会失败或得到 0×0。所以补命名空间、按内容 bbox 设 viewBox，
 * 再在最底层铺白矩形——否则透明背景转 PNG 会变黑底。
 *
 * @param {SVGSVGElement} svgEl 画布上的 svg 元素
 * @param {{ padding?: number, scale?: number }} options padding 留白像素、scale 像素倍率
 * @returns {Promise<{ blob: Blob, width: number, height: number }>}
 */
export async function svgToPngBlob(svgEl, options = {}) {
  const { padding = 24, scale = 2 } = options
  if (!svgEl) throw new Error('画布不存在')

  // 内容范围取内层 <g>（缩放/平移就作用在它身上），而不是整个画布
  const group = svgEl.querySelector('g') || svgEl
  const box = typeof group.getBBox === 'function' ? group.getBBox() : null
  if (!box || !box.width || !box.height) throw new Error('画布上没有可导出的内容')

  const width = Math.ceil(box.width + padding * 2)
  const height = Math.ceil(box.height + padding * 2)

  const clone = svgEl.cloneNode(true)
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  clone.setAttribute('viewBox', `${box.x - padding} ${box.y - padding} ${width} ${height}`)

  const bg = document.createElementNS('http://www.w3.org/2000/svg', 'rect')
  bg.setAttribute('x', String(box.x - padding))
  bg.setAttribute('y', String(box.y - padding))
  bg.setAttribute('width', String(width))
  bg.setAttribute('height', String(height))
  bg.setAttribute('fill', '#ffffff')
  clone.insertBefore(bg, clone.firstChild)

  const xml = new XMLSerializer().serializeToString(clone)
  const img = await loadImage('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml))

  const canvas = document.createElement('canvas')
  canvas.width = width * scale
  canvas.height = height * scale
  const ctx = canvas.getContext('2d')
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (!blob) throw new Error('浏览器不支持 canvas 导出')
  return { blob, width, height }
}

/** 转成 PNG 并立即触发下载，返回实际像素尺寸供提示用 */
export async function exportSvgToPng(svgEl, filename, options = {}) {
  const { blob, width, height } = await svgToPngBlob(svgEl, options)
  downloadBlob(filename, blob)
  return { width, height, bytes: blob.size }
}

function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('SVG 转图片失败'))
    img.src = src
  })
}
