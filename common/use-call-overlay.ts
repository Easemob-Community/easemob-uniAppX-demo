import { ref } from 'vue'
import { onShow, onHide, onUnload } from '@dcloudio/uni-app'

// 页面栈和 TabBar 会保留隐藏页面，只有前台页面可以绑定小窗视频画布。
export function useCallOverlay() {
	const active = ref(false)
	const hide = () => { active.value = false }
	onShow(() => { active.value = true })
	onHide(hide)
	onUnload(hide)
	return active
}
