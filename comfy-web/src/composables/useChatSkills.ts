import { ref } from 'vue'
import { ElMessage } from 'element-plus'
import { getChatSkills, type ChatSkill } from '@/api/workflow'

export function useChatSkills() {
  const skills = ref<ChatSkill[]>([])
  const selectedSkillId = ref('')
  const skillsLoading = ref(false)
  const skillsError = ref('')

  async function loadSkills() {
    if (skillsLoading.value) return
    skillsLoading.value = true
    skillsError.value = ''
    try {
      skills.value = await getChatSkills()
      if (selectedSkillId.value && !skills.value.some(skill => skill.id === selectedSkillId.value)) {
        selectedSkillId.value = ''
        ElMessage.info('原先选择的技能已移除，请重新选择')
      }
    } catch (error) { skillsError.value = error instanceof Error ? error.message : '技能列表加载失败' }
    finally { skillsLoading.value = false }
  }

  return { skills, selectedSkillId, skillsLoading, skillsError, loadSkills }
}
