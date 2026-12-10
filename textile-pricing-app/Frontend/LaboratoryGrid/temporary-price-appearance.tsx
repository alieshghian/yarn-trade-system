import { mountFormAppearance } from './form-appearance'

const host = document.getElementById('temporary-price-appearance')
const form = document.getElementById('temporary-price-form')
if (host && form) mountFormAppearance(host, form, 'pricing.temporary-price')
