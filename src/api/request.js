import axios from 'axios'

const request = axios.create({
  baseURL: '/api',      // 走 Vite 代理，不用写死 8080
  timeout: 60000        // LLM 解析比较慢，超时给足
})

// 请求拦截器：自动带上 Token
request.interceptors.request.use(config => {
  const token = localStorage.getItem('token')
  if (token) {
    config.headers.Authorization = `Bearer ${token}`
  }
  return config
})

// 响应拦截器：统一拆壳 + 处理未登录
request.interceptors.response.use(
  response => {
    const res = response.data
    // 后端统一返回 { code, msg, data }，这里直接把 data 交出去
    if (res.code === 200) {
      return res.data
    }
    // 业务异常（比如 404 笔记不存在、403 无权限）
    return Promise.reject(new Error(res.msg || '请求失败'))
  },
  error => {
    // 注意：你后端没配 authenticationEntryPoint，
    // 未认证返回的是 403 而不是 401，所以这里两个都要判断
    const status = error.response?.status
    if (status === 401 || status === 403) {
      localStorage.removeItem('token')
      // 已经在登录页就不要再跳一次，否则会把用户正在输入的登录表单刷掉
      if (window.location.pathname !== '/login') {
        window.location.href = '/login'
      }
    }

    // 把 axios 的英文报错换成用户能看懂的话，页面直接显示 e.message
    let friendly = ''
    if (!error.response) {
      friendly = error.code === 'ECONNABORTED' || error.code === 'ETIMEDOUT'
        ? '请求超时，请稍后再试'
        : '无法连接后端服务，请确认后端已启动'
    } else if (status === 502 || status === 503 || status === 504) {
      friendly = `后端服务暂不可用（HTTP ${status}）`
    } else if (status === 404) {
      friendly = '请求的资源不存在'
    } else if (status >= 500) {
      friendly = `服务器内部错误（HTTP ${status}）`
    } else {
      friendly = error.response?.data?.msg || `请求失败（HTTP ${status}）`
    }
    return Promise.reject(new Error(friendly))
  }
)

export default request