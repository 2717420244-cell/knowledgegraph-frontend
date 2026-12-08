import request from './request'

/** 登录，返回 { token, tokenType, expiresIn, username } */
export const login = (username, password) =>
  request.post('/auth/login', { username, password })

/** 注册：email 选填，后端按 @Email 校验 */
export const register = (username, password, email) =>
  request.post('/auth/register', { username, password, email: email || undefined })
